import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { songs, drops, members, artistSpotifyCache, type Club } from "@/db/schema";
import { normalizeArtistName, isUniqueViolation } from "./normalize";
import { getSpotifyAccessToken, searchSpotifyArtist, getSpotifyArtistById } from "./spotify";
import { getLikeCounts } from "./songLikes";
import { getSongRatingSummaries, type SongRatingSummary } from "./songRatings";
import { publicSongFilter } from "./publicSongs";

export { artistHref } from "./artistLink";

/**
 * Artist pages (2026-10-07 "Browse" round — see claude/next-build.md).
 * There's no real artist entity in this schema — songs.artist is free
 * text (design constraint flagged before building this) — so every
 * function here groups songs by normalizeArtistName(artist) rather
 * than a foreign key, and "this artist's page" is really just "every
 * song whose artist text normalizes to this key."
 */

export type ArtistSongEntry = {
  songId: number;
  title: string;
  artworkUrl: string | null;
  spotifyUri: string | null;
  dropId: number;
  dropNum: number;
  dropTitle: string | null;
  likeCount: number;
  rating: SongRatingSummary;
  /** Public attribution — curator credit ONLY (founder's explicit call:
   * a Listener Pick's real submitter, public elsewhere on the drop
   * page, stays unattributed here). Null for a Listener Pick, or for a
   * Curator Pick nobody claimed credit for. */
  curatorCredit: string | null;
  /** The curator behind curatorCredit's own public-profile slug, or null
   * when they don't have one yet, or there's no curatorCredit to link in
   * the first place (2026-10-26 round — see claude/next-build.md:
   * founder's own ask, "i like the link to be clickable" — same
   * render-as-plain-text fallback DropDetail's contributor list and
   * per-song credit already use). */
  curatorSlug: string | null;
  /** PRIVATE — true only when the viewer themselves curated or
   * submitted this song (as curator via curatorId, or as a listener via
   * submittedByMemberId) — never shown to anyone else. Always false
   * when no viewer is signed in. */
  isOwnPick: boolean;
};

export type ArtistPageData = {
  displayName: string;
  normalizedName: string;
  photoUrl: string | null;
  dropCount: number;
  totalLikes: number;
  mostLikedSong: { songId: number; title: string; likeCount: number } | null;
  songs: ArtistSongEntry[];
};

/** Everything an artist's page needs, or null if no published song's
 * artist text normalizes to this key — artist pages are purely derived
 * from song data, so there's no separate "does this artist exist" flag
 * to check. */
export async function getArtistPageData(
  club: Club,
  normalizedName: string,
  viewerMemberId?: number | null
): Promise<ArtistPageData | null> {
  const db = getDb();

  const rows = await db
    .select({
      id: songs.id,
      title: songs.title,
      artist: songs.artist,
      artworkUrl: songs.artworkUrl,
      spotifyUri: songs.spotifyUri,
      dropId: songs.dropId,
      dropNum: drops.num,
      dropTitle: drops.title,
      curatorCredit: songs.curatorCredit,
      curatorId: songs.curatorId,
      submittedByMemberId: songs.submittedByMemberId,
      pickType: songs.pickType,
    })
    .from(songs)
    .innerJoin(drops, eq(songs.dropId, drops.id))
    .where(and(eq(drops.clubId, club.id), isNotNull(drops.publishedAt), publicSongFilter()));

  const matches = rows.filter((r) => normalizeArtistName(r.artist) === normalizedName);
  if (matches.length === 0) return null;

  const songIds = matches.map((m) => m.id);
  // Distinct curatorIds across every matched song — just enough to
  // resolve curatorSlug below without a per-song query. Same list a
  // Curator Pick's curatorId could ever be (a Listener Pick's is always
  // null), so no separate pickType filter needed here.
  const curatorIds = [...new Set(matches.map((m) => m.curatorId).filter((id): id is number => id != null))];
  const [likeCounts, ratingSummaries, curatorRows] = await Promise.all([
    getLikeCounts(songIds),
    getSongRatingSummaries(songIds),
    curatorIds.length > 0
      ? db.select({ id: members.id, slug: members.slug }).from(members).where(inArray(members.id, curatorIds))
      : Promise.resolve([]),
  ]);
  const slugByCuratorId = new Map(curatorRows.map((r) => [r.id, r.slug]));

  const songsOut: ArtistSongEntry[] = matches
    .map((m) => ({
      songId: m.id,
      title: m.title,
      artworkUrl: m.artworkUrl,
      spotifyUri: m.spotifyUri,
      dropId: m.dropId,
      dropNum: m.dropNum,
      dropTitle: m.dropTitle,
      likeCount: likeCounts.get(m.id) ?? 0,
      rating: ratingSummaries.get(m.id) ?? { average: null, count: 0 },
      curatorCredit: m.pickType === "curator" ? m.curatorCredit : null,
      curatorSlug: m.pickType === "curator" && m.curatorId ? slugByCuratorId.get(m.curatorId) ?? null : null,
      isOwnPick:
        viewerMemberId != null && (m.curatorId === viewerMemberId || m.submittedByMemberId === viewerMemberId),
    }))
    .sort((a, b) => b.dropNum - a.dropNum);

  const dropCount = new Set(matches.map((m) => m.dropId)).size;
  const totalLikes = songsOut.reduce((sum, s) => sum + s.likeCount, 0);
  const mostLikedSong = songsOut.reduce<ArtistSongEntry | null>(
    (best, s) => (!best || s.likeCount > best.likeCount ? s : best),
    null
  );

  // First-seen raw casing stands in for a "display name" — there's no
  // canonical casing to prefer since there's no real artist entity.
  const displayName = matches[0].artist;
  const photoUrl = await getOrFetchArtistPhoto(club, normalizedName, displayName);

  return {
    displayName,
    normalizedName,
    photoUrl,
    dropCount,
    totalLikes,
    mostLikedSong:
      mostLikedSong && mostLikedSong.likeCount > 0
        ? { songId: mostLikedSong.songId, title: mostLikedSong.title, likeCount: mostLikedSong.likeCount }
        : null,
    songs: songsOut,
  };
}

export type ArtistFallbackData = {
  displayName: string;
  normalizedName: string;
  photoUrl: string | null;
};

/**
 * /artist/[name]'s not-featured-yet fallback (2026-10-26 round — see
 * claude/next-build.md: founder's report that clicking an artist from
 * Browse's live Spotify search 404'd for anyone never actually
 * featured in a drop here). Resolves straight from Spotify's own
 * artist lookup rather than this app's DB — there's no local row for
 * an artist nobody's featured yet, so unlike getArtistPageData above
 * this never touches songs/drops at all.
 *
 * Deliberately NOT cached in artistSpotifyCache the way
 * getOrFetchArtistPhoto below is: that table backs real, already-
 * featured artists, who need their photo forever after; this path is
 * for artists who may never be featured at all, so caching it would
 * just be rows that likely never get read twice. A fresh best-effort
 * lookup every time is cheap enough at this app's traffic.
 *
 * Exact id lookup when the click carried one (Browse's live search
 * results do — see artistHrefForSpotifyResult in artistLink.ts), a
 * plain name search otherwise (e.g. someone hits this URL directly).
 * Returns null — never a throw — whenever Spotify itself can't resolve
 * anything: no club Spotify connection, or the lookup/search coming up
 * empty. The page's own caller treats null as "really doesn't exist,
 * 404 like before" (founder's own call, 2026-10-26: "old 404 for now
 * i guess" for that one edge case).
 */
export async function getArtistFallbackData(
  club: Club,
  normalizedName: string,
  displayNameHint: string,
  spotifyArtistId?: string | null
): Promise<ArtistFallbackData | null> {
  const accessToken = await getSpotifyAccessToken(club);
  if (!accessToken) return null;

  const match = spotifyArtistId
    ? await getSpotifyArtistById(accessToken, spotifyArtistId)
    : await searchSpotifyArtist(accessToken, displayNameHint);
  if (!match) return null;

  return {
    displayName: match.name || displayNameHint,
    normalizedName,
    photoUrl: match.photoUrl,
  };
}

/**
 * Cache-or-fetch an artist's Spotify photo (2026-10-07 — see
 * claude/next-build.md: "pull spotify data now that i know there's no
 * real repercussion"). Cached forever once resolved — no TTL, no
 * override UI yet (founder's own call: "ill fix later," i.e. by
 * deleting the cache row to force a re-fetch). Null, not a throw,
 * whenever Spotify search should just be skipped: no cached row yet,
 * no club Spotify connection, or the lookup itself failing — every
 * caller treats null as "show the gradient placeholder instead."
 */
export async function getOrFetchArtistPhoto(
  club: Club,
  normalizedName: string,
  displayNameHint: string
): Promise<string | null> {
  const db = getDb();
  const [cached] = await db
    .select({ photoUrl: artistSpotifyCache.photoUrl })
    .from(artistSpotifyCache)
    .where(eq(artistSpotifyCache.normalizedName, normalizedName))
    .limit(1);
  if (cached) return cached.photoUrl;

  const accessToken = await getSpotifyAccessToken(club);
  if (!accessToken) return null;

  const match = await searchSpotifyArtist(accessToken, displayNameHint);
  const photoUrl = match?.photoUrl ?? null;

  try {
    await db.insert(artistSpotifyCache).values({
      normalizedName,
      spotifyArtistId: match?.id ?? null,
      photoUrl,
    });
  } catch (err) {
    // Lost a race with a concurrent lookup for the same artist — fine,
    // the other write already cached it; this isn't a real failure.
    if (!isUniqueViolation(err)) throw err;
  }

  return photoUrl;
}

/**
 * Just the artist's display name, for the browser tab title
 * (2026-12-06 QA sweep). One small query instead of the whole artist
 * page load. Null when no published song by this artist is on the site.
 */
export async function getArtistDisplayName(club: Club, normalizedName: string): Promise<string | null> {
  const db = getDb();
  const [row] = await db
    .select({ artist: songs.artist })
    .from(songs)
    .innerJoin(drops, eq(songs.dropId, drops.id))
    .where(
      and(
        eq(drops.clubId, club.id),
        isNotNull(drops.publishedAt),
        publicSongFilter(),
        sql`lower(trim(${songs.artist})) = ${normalizedName}`
      )
    )
    .limit(1);
  return row?.artist ?? null;
}
