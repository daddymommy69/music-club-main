/**
 * Song swap's pure rules (2026-12-21), kept apart from the database code
 * in swap.ts so they can be unit-tested. Jacob's calls, from the
 * planning questions:
 *   - Schedule: 2.5 weeks to add songs, 1 week to vote, then a
 *     half-week break before the next round opens. Editable per round.
 *   - One song each, swappable until voting opens.
 *   - Vote for up to 3 favorites, 1 point each, never your own.
 *     Voting is optional.
 *   - Ties share a spot (1, 1, 3…).
 */

export const DAY_MS = 24 * 60 * 60 * 1000;
export const SUBMIT_DAYS = 17.5;
export const VOTE_DAYS = 7;
export const BREAK_DAYS = 3.5;
export const MAX_VOTES = 3;
export const MAX_COMMENT = 400;

export type SwapPhase = "upcoming" | "submitting" | "voting" | "results";

export type RoundDates = { opensAt: Date; votingAt: Date; closesAt: Date };

export function phaseOf(round: RoundDates, now: Date = new Date()): SwapPhase {
  const t = now.getTime();
  if (t < round.opensAt.getTime()) return "upcoming";
  if (t < round.votingAt.getTime()) return "submitting";
  if (t < round.closesAt.getTime()) return "voting";
  return "results";
}

/** The default dates for a round that opens at `opensAt`. */
export function defaultSchedule(opensAt: Date): RoundDates {
  const votingAt = new Date(opensAt.getTime() + SUBMIT_DAYS * DAY_MS);
  const closesAt = new Date(votingAt.getTime() + VOTE_DAYS * DAY_MS);
  return { opensAt, votingAt, closesAt };
}

/** When the round after one ending at `closesAt` opens. */
export function nextOpensAt(closesAt: Date): Date {
  return new Date(closesAt.getTime() + BREAK_DAYS * DAY_MS);
}

/** Dates must run forward: opens < voting < closes. */
export function datesInOrder(d: RoundDates): boolean {
  return (
    !Number.isNaN(d.opensAt.getTime()) &&
    d.opensAt.getTime() < d.votingAt.getTime() &&
    d.votingAt.getTime() < d.closesAt.getTime()
  );
}

/** Standard competition ranking: highest points first, ties share a
 * spot and the next spot skips (1, 1, 3). Equal points keep their
 * incoming order, so pass entries in a stable order. */
export function rankByPoints<T extends { points: number }>(entries: T[]): (T & { rank: number })[] {
  const sorted = entries
    .map((e, i) => ({ e, i }))
    .sort((a, b) => b.e.points - a.e.points || a.i - b.i)
    .map((x) => x.e);
  let lastPoints: number | null = null;
  let lastRank = 0;
  return sorted.map((e, i) => {
    if (lastPoints === null || e.points !== lastPoints) {
      lastRank = i + 1;
      lastPoints = e.points;
    }
    return { ...e, rank: lastRank };
  });
}

/** The same shuffled order every time for one round (so the playlist
 * and the voting list never hint at who added a song first), different
 * between rounds. Small seeded PRNG (mulberry32) + Fisher–Yates. */
export function seededShuffle<T>(items: T[], seed: number): T[] {
  let a = seed >>> 0 || 1;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out = items.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** What kind of link a player pasted. */
export type SwapLink =
  | { kind: "spotify"; trackId: string }
  | { kind: "apple" }
  | { kind: "youtube" }
  | { kind: "other" }
  | null;

export function parseSwapLink(raw: string): SwapLink {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase();
  const is = (base: string) => host === base || host.endsWith(`.${base}`);
  if (is("spotify.com")) {
    const m = url.pathname.match(/\/track\/([A-Za-z0-9]{22})/);
    return m ? { kind: "spotify", trackId: m[1] } : { kind: "other" };
  }
  if (is("apple.com")) return { kind: "apple" };
  if (is("youtube.com") || is("youtu.be")) return { kind: "youtube" };
  return { kind: "other" };
}

/** Parses a pasted block of prompts: one per line, leading "- ", "* ",
 * "•" or "1." markers stripped, blanks and duplicates dropped. Handles
 * the prompt page's "Copy loved list" output as is. */
export function parsePromptLines(block: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of block.split(/\r?\n/)) {
    const text = line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "").trim().slice(0, 140);
    const key = text.toLowerCase();
    if (!text || seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/** "round 3", or "test round 1" for a test round (stored as -1). */
export function roundLabel(round: { num: number; isTest: boolean }) {
  return round.isTest ? `test round ${Math.abs(round.num)}` : `round ${round.num}`;
}
