import { and, asc, desc, eq, inArray, isNotNull, or, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import { drops, songs, type Club, type Drop } from "@/db/schema";
import { getLikeCounts } from "./songLikes";
import { getSongRatingSummaries, type SongRatingSummary } from "./songRatings";
import { getAllUsersDirectory } from "./userProfile";
import { getSpotifyAccessToken, searchSpotifyTracks } from "./spotify";
import { sameSongByTitleArtist } from "./songMatch";
import { artistHref } from "./artistLink";
import { userHref } from "./userHref";
import {
  GROUP_CAPS,
  dropLabel,
  formatDropMonth,
  groupArtists,
  includesQuery,
  pickDrops,
  pickPeople,
  type MatchedSongRow,
} from "./siteSearchMatch";
import { publicSongFilter } from "./publicSongs";

/**
 * Site-wide header search (2026-12-04 — claude/search-spec.md). One
 * dropdown under the header bar, grouped: songs on the site, artists,
 * people, drops, then Spotify. Site groups and Spotify are fetched as
 * two separate requests (/api/search?scope=site|spotify) so a slow
 * Spotify call never holds up the site results.
 *
 * Read-only, published drops only, same visibility as Browse.
 */

/** How many matched songs to pull before grouping. Generous so artist
 * song counts and drop matches are right; still tiny at this scale. */
const MATCH_ROW_LIMIT = 300;

export type SearchSong = {
  songId: number;
  title: string;
  artist: string;
  artworkUrl: string | null;
  spotifyUri: string | null;
  dropNum: number;
  likeCount: number;
  rating: SongRatingSummary;
  href: string;
  /** Already in the open drop (only computed when canAdd). */
  inDrop: boolean;
};

export type SearchArtist = {
  name: string;
  songCount: number;
  dropCount: number;
  artworkUrl: string | null;
  href: string;
};

export type SearchPerson = {
  name: string;
  slug: string;
  isCurator: boolean;
  songCount: number;
  href: string;
};

export type SearchDrop = {
  num: number;
  label: string;
  /** Up to four artwork urls for the mini 2×2 cover. */
  covers: (string | null)[];
  detail: string;
  href: string;
};

export type SearchSpotifyTrack = {
  id: string;
  title: string;
  artist: string;
  album: string | null;
  artworkUrl: string | null;
  externalUrl: string | null;
  artistSpotifyId: string | null;
  inDrop: boolean;
};

export type SiteSearchResults = {
  songs: SearchSong[];
  artists: SearchArtist[];
  people: SearchPerson[];
  drops: SearchDrop[];
};

/** Escape LIKE wildcards so typing "%" or "_" searches for them literally. */
function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

async function getOpenDropSongKeys(openDrop: Drop | null): Promise<{ title: string; artist: string }[]> {
  if (!openDrop) return [];
  const db = getDb();
  return db.select({ title: songs.title, artist: songs.artist }).from(songs).where(eq(songs.dropId, openDrop.id));
}

function isInDrop(keys: { title: string; artist: string }[], title: string, artist: string): boolean {
  return keys.some((k) => sameSongByTitleArtist(k.title, k.artist, title, artist));
}

export type SiteGroupCaps = { songs: number; artists: number; people: number; drops: number };

/** Browse's full results page (2026-12-05) shows 5 per group; the
 * header dropdown keeps the smaller GROUP_CAPS. */
export const BROWSE_RESULT_CAPS: SiteGroupCaps & { spotify: number } = {
  songs: 5,
  artists: 5,
  people: 5,
  drops: 5,
  spotify: 5,
};

export async function searchSite(
  club: Club,
  q: string,
  openDrop: Drop | null,
  canAdd: boolean,
  caps: SiteGroupCaps = GROUP_CAPS
): Promise<SiteSearchResults> {
  const db = getDb();
  const like = `%${escapeLike(q.trim().toLowerCase())}%`;

  const [matchedRows, publishedDrops, directory, openDropKeys] = await Promise.all([
    db
      .select({
        songId: songs.id,
        title: songs.title,
        artist: songs.artist,
        artworkUrl: songs.artworkUrl,
        spotifyUri: songs.spotifyUri,
        dropId: songs.dropId,
        dropNum: drops.num,
      })
      .from(songs)
      .innerJoin(drops, eq(songs.dropId, drops.id))
      .where(
        and(
          eq(drops.clubId, club.id),
          isNotNull(drops.publishedAt),
          publicSongFilter(),
          or(sql`lower(${songs.title}) LIKE ${like}`, sql`lower(${songs.artist}) LIKE ${like}`)
        )
      )
      .orderBy(desc(drops.num), asc(songs.position))
      .limit(MATCH_ROW_LIMIT),
    db
      .select({ id: drops.id, num: drops.num, publishedAt: drops.publishedAt })
      .from(drops)
      .where(and(eq(drops.clubId, club.id), isNotNull(drops.publishedAt))),
    getAllUsersDirectory(club.id),
    canAdd ? getOpenDropSongKeys(openDrop) : Promise.resolve([]),
  ]);

  const rows: (MatchedSongRow & { spotifyUri: string | null })[] = matchedRows.map((r) => ({
    ...r,
    dropId: r.dropId as number,
  }));

  // Songs: title matches before artist-only matches, newest drop first
  // within each (the query is already ordered by drop).
  const songRows = [...rows]
    .sort((a, b) => Number(!includesQuery(a.title, q)) - Number(!includesQuery(b.title, q)))
    .slice(0, caps.songs);
  const songIds = songRows.map((s) => s.songId);
  const [likeCounts, ratings] = await Promise.all([getLikeCounts(songIds), getSongRatingSummaries(songIds)]);
  const songsOut: SearchSong[] = songRows.map((s) => ({
    songId: s.songId,
    title: s.title,
    artist: s.artist,
    artworkUrl: s.artworkUrl,
    spotifyUri: s.spotifyUri,
    dropNum: s.dropNum,
    likeCount: likeCounts.get(s.songId) ?? 0,
    rating: ratings.get(s.songId) ?? { average: null, count: 0 },
    href: `/drop/${s.dropNum}`,
    inDrop: canAdd && isInDrop(openDropKeys, s.title, s.artist),
  }));

  const artists: SearchArtist[] = groupArtists(rows, q, caps.artists).map((a) => ({
    name: a.displayName,
    songCount: a.songCount,
    dropCount: a.dropCount,
    artworkUrl: a.artworkUrl,
    href: artistHref(a.displayName),
  }));

  const people: SearchPerson[] = pickPeople(directory, q, caps.people).map((p) => ({
    name: p.name,
    slug: p.slug,
    isCurator: p.isCurator,
    songCount: p.songCount,
    href: userHref(p.slug),
  }));

  const dropMatches = pickDrops(publishedDrops, rows, q, caps.drops);
  const coverRows = dropMatches.length
    ? await db
        .select({ dropId: songs.dropId, artworkUrl: songs.artworkUrl })
        .from(songs)
        .where(and(inArray(songs.dropId, dropMatches.map((d) => d.dropId)), publicSongFilter()))
        .orderBy(asc(songs.position), asc(songs.createdAt))
    : [];
  const coversByDrop = new Map<number, (string | null)[]>();
  const songCountByDrop = new Map<number, number>();
  for (const c of coverRows) {
    const id = c.dropId as number;
    songCountByDrop.set(id, (songCountByDrop.get(id) ?? 0) + 1);
    const list = coversByDrop.get(id) ?? [];
    if (list.length < 4) list.push(c.artworkUrl);
    coversByDrop.set(id, list);
  }
  const dropsOut: SearchDrop[] = dropMatches.map((d) => {
    const month = formatDropMonth(d.publishedAt);
    const count = songCountByDrop.get(d.dropId) ?? 0;
    const lead = d.matchedSongTitle ? `has "${d.matchedSongTitle}"` : `${count} song${count === 1 ? "" : "s"}`;
    return {
      num: d.num,
      label: dropLabel(d.num),
      covers: coversByDrop.get(d.dropId) ?? [],
      detail: month ? `${lead} · ${month}` : lead,
      href: `/drop/${d.num}`,
    };
  });

  return { songs: songsOut, artists, people, drops: dropsOut };
}

/** Published, publicly shown songs that match any of these Spotify
 * URIs or titles: the songs a Spotify result would duplicate. */
async function getPublishedMatches(
  club: Club,
  uris: string[],
  lowerTitles: string[]
): Promise<{ title: string; artist: string; spotifyUri: string | null }[]> {
  if (uris.length === 0) return [];
  const db = getDb();
  return db
    .select({ title: songs.title, artist: songs.artist, spotifyUri: songs.spotifyUri })
    .from(songs)
    .innerJoin(drops, eq(songs.dropId, drops.id))
    .where(
      and(
        eq(drops.clubId, club.id),
        isNotNull(drops.publishedAt),
        publicSongFilter(),
        or(inArray(songs.spotifyUri, uris), inArray(sql`lower(trim(${songs.title}))`, lowerTitles))
      )
    );
}

/** null = Spotify isn't connected or didn't answer; the client just
 * leaves the group out. */
export async function searchSpotifyGroup(
  club: Club,
  q: string,
  openDrop: Drop | null,
  canAdd: boolean,
  limit: number = GROUP_CAPS.spotify
): Promise<SearchSpotifyTrack[] | null> {
  const token = await getSpotifyAccessToken(club).catch(() => null);
  if (!token) return null;
  // Ask for a few extra so dropping songs already on the site
  // (2026-12-06 QA sweep: "Sei Luv" showed under both Songs on the site
  // and From Spotify) still leaves a full list.
  const [fetched, openDropKeys] = await Promise.all([
    searchSpotifyTracks(token, q, limit + 5),
    canAdd ? getOpenDropSongKeys(openDrop) : Promise.resolve([]),
  ]);
  const onSite = await getPublishedMatches(
    club,
    fetched.map((t) => `spotify:track:${t.id}`),
    fetched.map((t) => t.title.trim().toLowerCase())
  );
  const tracks = fetched
    .filter(
      (t) =>
        !onSite.some(
          (s) => s.spotifyUri === `spotify:track:${t.id}` || sameSongByTitleArtist(s.title, s.artist, t.title, t.artist)
        )
    )
    .slice(0, limit);
  return tracks.map((t) => ({
    id: t.id,
    title: t.title,
    artist: t.artist,
    album: t.album ?? null,
    artworkUrl: t.artworkUrl,
    externalUrl: t.externalUrl,
    artistSpotifyId: t.artistSpotifyId,
    inDrop: canAdd && isInDrop(openDropKeys, t.title, t.artist),
  }));
}
