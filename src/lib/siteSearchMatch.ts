import { normalizeArtistName } from "./normalize";

/**
 * Pure matching/grouping helpers for the site-wide header search
 * (2026-12-04 — see src/lib/siteSearch.ts). Kept free of DB imports so
 * they're unit-testable (siteSearchMatch.test.ts) and so the grouping
 * rules live in one obvious place.
 */

export const MIN_QUERY_LENGTH = 2;

export const GROUP_CAPS = {
  songs: 3,
  artists: 2,
  people: 2,
  drops: 2,
  spotify: 3,
} as const;

/** Lowercased, trimmed, inner whitespace collapsed. */
export function normalizeQuery(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, " ");
}

/**
 * A drop number the query is asking for, if any: "3", "03", "drop 3",
 * "drop03", "#3", "drop #3". Anything else (including "3 feet high")
 * is not a drop-number query.
 */
export function parseDropNumber(q: string): number | null {
  const m = normalizeQuery(q).match(/^(?:drop\s*)?#?\s*(\d{1,4})$/);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 ? n : null;
}

/** Long enough to search: 2+ characters, or a bare drop number like
 * "3" (the spec's "3" → Drop 3 case). */
export function isSearchableQuery(q: string): boolean {
  const t = q.trim();
  return t.length >= MIN_QUERY_LENGTH || parseDropNumber(t) != null;
}

export function includesQuery(haystack: string | null | undefined, q: string): boolean {
  if (!haystack) return false;
  const needle = normalizeQuery(q);
  return needle.length > 0 && haystack.toLowerCase().includes(needle);
}

export type MatchedSongRow = {
  songId: number;
  title: string;
  artist: string;
  artworkUrl: string | null;
  dropId: number;
  dropNum: number;
};

export type ArtistGroupEntry = {
  displayName: string;
  normalizedName: string;
  songCount: number;
  dropCount: number;
  artworkUrl: string | null;
};

/**
 * Distinct artists among the matched songs whose *artist name* matches
 * (a title-only match doesn't make the artist a hit). Same normalized
 * grouping key as the Browse directory. Ordered: names that start with
 * the query first, then most songs, then alphabetical.
 */
export function groupArtists(rows: MatchedSongRow[], q: string, cap: number = GROUP_CAPS.artists): ArtistGroupEntry[] {
  const needle = normalizeQuery(q);
  const byKey = new Map<string, { displayName: string; songs: number; drops: Set<number>; artworkUrl: string | null }>();
  for (const row of rows) {
    if (!includesQuery(row.artist, q)) continue;
    const key = normalizeArtistName(row.artist);
    const entry = byKey.get(key) ?? { displayName: row.artist.trim(), songs: 0, drops: new Set<number>(), artworkUrl: null };
    entry.songs += 1;
    entry.drops.add(row.dropId);
    if (!entry.artworkUrl && row.artworkUrl) entry.artworkUrl = row.artworkUrl;
    byKey.set(key, entry);
  }
  return Array.from(byKey.entries())
    .map(([normalizedName, v]) => ({
      displayName: v.displayName,
      normalizedName,
      songCount: v.songs,
      dropCount: v.drops.size,
      artworkUrl: v.artworkUrl,
    }))
    .sort((a, b) => {
      const aStarts = a.normalizedName.startsWith(needle) ? 0 : 1;
      const bStarts = b.normalizedName.startsWith(needle) ? 0 : 1;
      if (aStarts !== bStarts) return aStarts - bStarts;
      if (a.songCount !== b.songCount) return b.songCount - a.songCount;
      return a.displayName.localeCompare(b.displayName);
    })
    .slice(0, cap);
}

export type PublishedDropRow = { id: number; num: number; publishedAt: Date | string | null };

export type DropMatch = {
  dropId: number;
  num: number;
  publishedAt: Date | string | null;
  /** The first matching song's title, when the drop matched by song. */
  matchedSongTitle: string | null;
};

/**
 * Published drops that match: the drop whose number was asked for comes
 * first, then drops containing a matching song (title or artist —
 * founder's Q45 call), newest first. Each drop appears once.
 */
export function pickDrops(
  publishedDrops: PublishedDropRow[],
  matchedSongs: MatchedSongRow[],
  q: string,
  cap: number = GROUP_CAPS.drops
): DropMatch[] {
  const out: DropMatch[] = [];
  const seen = new Set<number>();
  const firstSongByDrop = new Map<number, string>();
  for (const s of matchedSongs) {
    if (!firstSongByDrop.has(s.dropId)) firstSongByDrop.set(s.dropId, s.title);
  }

  const askedNum = parseDropNumber(q);
  if (askedNum != null) {
    const d = publishedDrops.find((p) => p.num === askedNum);
    if (d) {
      out.push({ dropId: d.id, num: d.num, publishedAt: d.publishedAt, matchedSongTitle: firstSongByDrop.get(d.id) ?? null });
      seen.add(d.id);
    }
  }

  const bySongs = publishedDrops
    .filter((d) => !seen.has(d.id) && firstSongByDrop.has(d.id))
    .sort((a, b) => b.num - a.num);
  for (const d of bySongs) {
    out.push({ dropId: d.id, num: d.num, publishedAt: d.publishedAt, matchedSongTitle: firstSongByDrop.get(d.id) ?? null });
  }
  return out.slice(0, cap);
}

export type PersonCandidate = { name: string; slug: string; isCurator: boolean; songCount: number };

/** Members whose name or slug contains the query, in the directory's
 * own order (curators first). */
export function pickPeople<T extends PersonCandidate>(people: T[], q: string, cap: number = GROUP_CAPS.people): T[] {
  return people.filter((p) => includesQuery(p.name, q) || includesQuery(p.slug, q)).slice(0, cap);
}

/** "Oct 2026" — short month + year, UTC so server and client agree. */
export function formatDropMonth(publishedAt: Date | string | null): string | null {
  if (!publishedAt) return null;
  const d = typeof publishedAt === "string" ? new Date(publishedAt) : publishedAt;
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

/** Zero-padded drop label used in the dropdown: "Drop 03". */
export function dropLabel(num: number): string {
  return `Drop ${String(num).padStart(2, "0")}`;
}
