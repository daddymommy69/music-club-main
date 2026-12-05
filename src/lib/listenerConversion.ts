import { and, asc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db/client";
import { drops, members, songs, type Club } from "@/db/schema";
import { sameSongByTitleArtist } from "./songMatch";
import {
  addTracksToPlaylist,
  getPlaylistTrackUris,
  getSpotifyAccessToken,
  playlistIdFromUrl,
  removePlaylistFromLibrary,
  searchSpotifyTrack,
} from "./spotify";

/**
 * One-time move of every old Listener Pick onto its drop as a Curator
 * Pick (2026-12-04 — see claude/next-build.md). Listener Picks are being
 * switched off (src/lib/features.ts), and every existing one was really
 * a curator's song that landed in the wrong place. The founder confirmed
 * "all old listener picks are curators."
 *
 * Founder's rules for the move:
 * - All of them move. If the same song is already a Curator Pick on that
 *   drop, skip it and keep the original credit (that row stays a hidden
 *   Listener Pick, untouched).
 * - Credit stays with whoever submitted it, and it counts everywhere: the
 *   drop's "curators:" line, profiles and the leaderboard.
 * - Shipped drops: append to the real Spotify playlist, at the end, with
 *   no emails. Ship-time auto-build already put every song on the drop
 *   into that playlist, Listener Picks included, so anything already
 *   there is left alone rather than added twice.
 * - The separate "Drop N — Listener Picks" playlists get removed from
 *   Spotify.
 *
 * planListenerConversion() is the dry run and changes nothing.
 * runListenerConversion() works out the same plan again and carries it
 * out. Running it twice is safe: converted rows are no longer
 * pickType='listener', so a second run finds nothing new to move.
 */

export type ConversionStatus = "convert" | "duplicate" | "no-curator" | "canceled-drop";

export type ConversionPlanItem = {
  songId: number;
  dropId: number;
  dropNum: number;
  dropShipped: boolean;
  dropHasPlaylist: boolean;
  title: string;
  artist: string;
  submitterName: string | null;
  status: ConversionStatus;
  /** Plain-language reason for anything other than "convert". */
  note: string | null;
};

export type PlaylistRemovalPlan = { dropId: number; dropNum: number; url: string };

export type ConversionPlan = {
  items: ConversionPlanItem[];
  playlistsToRemove: PlaylistRemovalPlan[];
  spotifyConnected: boolean;
};

type PlanInternals = ConversionPlan & {
  raw: Map<
    number,
    {
      memberId: number | null;
      memberName: string | null;
      spotifyUri: string | null;
      artworkUrl: string | null;
      dropSpotifyUrl: string | null;
    }
  >;
};

async function buildPlan(club: Club): Promise<PlanInternals> {
  const db = getDb();

  const listenerRows = await db
    .select({
      songId: songs.id,
      dropId: songs.dropId,
      title: songs.title,
      artist: songs.artist,
      spotifyUri: songs.spotifyUri,
      artworkUrl: songs.artworkUrl,
      memberId: songs.submittedByMemberId,
      memberName: members.name,
      memberIsCurator: members.isCurator,
      dropNum: drops.num,
      publishedAt: drops.publishedAt,
      canceledAt: drops.canceledAt,
      dropSpotifyUrl: drops.spotifyUrl,
    })
    .from(songs)
    .innerJoin(drops, eq(drops.id, songs.dropId))
    .leftJoin(members, eq(members.id, songs.submittedByMemberId))
    .where(and(eq(drops.clubId, club.id), eq(songs.pickType, "listener")))
    .orderBy(asc(drops.num), asc(songs.createdAt), asc(songs.id));

  const dropIds = [...new Set(listenerRows.map((r) => r.dropId))];
  const curatorRows =
    dropIds.length === 0
      ? []
      : await db
          .select({
            dropId: songs.dropId,
            title: songs.title,
            artist: songs.artist,
            spotifyUri: songs.spotifyUri,
            curatorCredit: songs.curatorCredit,
          })
          .from(songs)
          .where(and(inArray(songs.dropId, dropIds), eq(songs.pickType, "curator")));

  // What each drop already holds as Curator Picks. Grows as this plan
  // marks rows to convert, so two Listener Picks of the same song on one
  // drop only move once.
  const onDrop = new Map<number, { title: string; artist: string; spotifyUri: string | null; credit: string | null }[]>();
  for (const c of curatorRows) {
    const list = onDrop.get(c.dropId) ?? [];
    list.push({ title: c.title, artist: c.artist, spotifyUri: c.spotifyUri, credit: c.curatorCredit });
    onDrop.set(c.dropId, list);
  }

  const items: ConversionPlanItem[] = [];
  const raw: PlanInternals["raw"] = new Map();

  for (const r of listenerRows) {
    raw.set(r.songId, {
      memberId: r.memberId,
      memberName: r.memberName,
      spotifyUri: r.spotifyUri,
      artworkUrl: r.artworkUrl,
      dropSpotifyUrl: r.dropSpotifyUrl,
    });

    const base = {
      songId: r.songId,
      dropId: r.dropId,
      dropNum: r.dropNum,
      dropShipped: r.publishedAt != null,
      dropHasPlaylist: !!r.dropSpotifyUrl,
      title: r.title,
      artist: r.artist,
      submitterName: r.memberName,
    };

    if (r.canceledAt != null) {
      items.push({ ...base, status: "canceled-drop", note: "That drop was canceled — left as is." });
      continue;
    }
    if (!r.memberId || r.memberIsCurator == null) {
      items.push({ ...base, status: "no-curator", note: "Can't tell who submitted it — left as is." });
      continue;
    }
    if (!r.memberIsCurator) {
      items.push({
        ...base,
        status: "no-curator",
        note: `${r.memberName ?? "That member"} isn't a curator anymore — left as is.`,
      });
      continue;
    }

    const existing = onDrop.get(r.dropId) ?? [];
    const dupe = existing.find(
      (e) =>
        (r.spotifyUri != null && e.spotifyUri != null && e.spotifyUri === r.spotifyUri) ||
        sameSongByTitleArtist(e.title, e.artist, r.title, r.artist)
    );
    if (dupe) {
      items.push({
        ...base,
        status: "duplicate",
        note: `Already on drop ${r.dropNum}${dupe.credit ? ` (picked by ${dupe.credit})` : ""} — skipped.`,
      });
      continue;
    }

    items.push({ ...base, status: "convert", note: null });
    existing.push({ title: r.title, artist: r.artist, spotifyUri: r.spotifyUri, credit: r.memberName });
    onDrop.set(r.dropId, existing);
  }

  const playlistDrops = await db
    .select({ dropId: drops.id, dropNum: drops.num, url: drops.listenerPlaylistUrl })
    .from(drops)
    .where(eq(drops.clubId, club.id))
    .orderBy(asc(drops.num));
  const playlistsToRemove = playlistDrops
    .filter((d): d is { dropId: number; dropNum: number; url: string } => !!d.url)
    .map((d) => ({ dropId: d.dropId, dropNum: d.dropNum, url: d.url }));

  return { items, playlistsToRemove, spotifyConnected: !!club.spotifyRefreshToken, raw };
}

/** Dry run: exactly what runListenerConversion would do. Changes nothing. */
export async function planListenerConversion(club: Club): Promise<ConversionPlan> {
  const { items, playlistsToRemove, spotifyConnected } = await buildPlan(club);
  return { items, playlistsToRemove, spotifyConnected };
}

export type SpotifyOutcome =
  | "added"
  | "already-there"
  | "not-found"
  | "failed"
  | "no-playlist"
  | "not-shipped"
  | "no-connection"
  | "skipped";

export type ConversionResultItem = ConversionPlanItem & { converted: boolean; spotify: SpotifyOutcome };

export type ConversionResult = {
  items: ConversionResultItem[];
  playlists: { dropNum: number; url: string; removed: boolean }[];
};

export async function runListenerConversion(club: Club): Promise<ConversionResult> {
  const db = getDb();
  const plan = await buildPlan(club);

  const results: ConversionResultItem[] = plan.items.map((item) => ({
    ...item,
    converted: false,
    spotify: "skipped",
  }));

  // 1. Database: re-file each row as a Curator Pick credited to whoever
  //    submitted it. Same fields /api/room/picks/spotify sets for a
  //    curator's direct add. A row carries one role's fields, never both.
  //    The pickType='listener' guard makes a double click harmless.
  for (const res of results) {
    if (res.status !== "convert") continue;
    const info = plan.raw.get(res.songId);
    if (!info?.memberId) continue;
    const updated = await db
      .update(songs)
      .set({
        pickType: "curator",
        curatorId: info.memberId,
        curatorCredit: info.memberName,
        submittedByMemberId: null,
      })
      .where(and(eq(songs.id, res.songId), eq(songs.pickType, "listener")))
      .returning({ id: songs.id });
    res.converted = updated.length > 0;
  }

  // 2. Spotify: append moved songs to their shipped drop's playlist.
  const accessToken = await getSpotifyAccessToken(club);
  const byDrop = new Map<number, ConversionResultItem[]>();
  for (const res of results) {
    if (!res.converted) continue;
    if (!res.dropShipped) {
      // The drop's still open. Ship-time auto-build will pick it up.
      res.spotify = "not-shipped";
      continue;
    }
    if (!res.dropHasPlaylist) {
      res.spotify = "no-playlist";
      continue;
    }
    if (!accessToken) {
      res.spotify = "no-connection";
      continue;
    }
    const list = byDrop.get(res.dropId) ?? [];
    list.push(res);
    byDrop.set(res.dropId, list);
  }

  if (accessToken) {
    for (const [, dropItems] of byDrop) {
      const info = plan.raw.get(dropItems[0].songId);
      const playlistId = info?.dropSpotifyUrl ? playlistIdFromUrl(info.dropSpotifyUrl) : null;
      if (!playlistId) {
        for (const res of dropItems) res.spotify = "no-playlist";
        continue;
      }
      const existingUris = await getPlaylistTrackUris(accessToken, playlistId);
      if (!existingUris) {
        // Couldn't read the playlist, so don't risk adding duplicates.
        for (const res of dropItems) res.spotify = "failed";
        continue;
      }
      const present = new Set(existingUris);

      const toAdd: { res: ConversionResultItem; uri: string }[] = [];
      for (const res of dropItems) {
        const songInfo = plan.raw.get(res.songId);
        let uri = songInfo?.spotifyUri ?? null;
        if (!uri) {
          const match = await searchSpotifyTrack(accessToken, res.title, res.artist);
          if (match) {
            uri = match.uri;
            const patch: { spotifyUri: string; artworkUrl?: string } = { spotifyUri: match.uri };
            if (!songInfo?.artworkUrl && match.artworkUrl) patch.artworkUrl = match.artworkUrl;
            await db.update(songs).set(patch).where(eq(songs.id, res.songId));
          }
        }
        if (!uri) {
          res.spotify = "not-found";
          continue;
        }
        if (present.has(uri)) {
          res.spotify = "already-there";
          continue;
        }
        present.add(uri);
        toAdd.push({ res, uri });
      }

      if (toAdd.length > 0) {
        const ok = await addTracksToPlaylist(
          accessToken,
          playlistId,
          toAdd.map((t) => t.uri)
        );
        for (const t of toAdd) t.res.spotify = ok ? "added" : "failed";
      }
    }
  }

  // 3. Remove the old "Drop N — Listener Picks" playlists from Spotify,
  //    and clear the link only once Spotify confirms it's gone.
  const playlists: ConversionResult["playlists"] = [];
  for (const p of plan.playlistsToRemove) {
    const playlistId = playlistIdFromUrl(p.url);
    let removed = false;
    if (accessToken && playlistId) {
      removed = await removePlaylistFromLibrary(accessToken, playlistId);
    }
    if (removed) {
      await db
        .update(drops)
        .set({ listenerPlaylistUrl: null, listenerPlaylistBuiltAt: null })
        .where(eq(drops.id, p.dropId));
    }
    playlists.push({ dropNum: p.dropNum, url: p.url, removed });
  }

  return { items: results, playlists };
}
