import { and, asc, desc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { getDb } from "@/db/client";
import {
  members,
  swapBlocked,
  swapComments,
  swapEntries,
  swapPrompts,
  swapRounds,
  swapVotes,
  type Club,
  type Member,
  type SwapPrompt,
  type SwapRound,
} from "@/db/schema";
import {
  getSpotifyAccessToken,
  getSpotifyTrackById,
  searchSpotifyTrack,
  createSpotifyPlaylist,
  addTracksToPlaylist,
  uploadPlaylistCover,
} from "./spotify";
import { resolveAppleMusicTrack } from "./appleMusic";
import { buildDropCoverJpegBase64 } from "./dropCover";
import { sendSms } from "./sms";
import { sendEmail } from "./email";
import { siteUrl } from "./site";
import { SONG_SWAP_PUBLIC } from "./features";
import {
  MAX_COMMENT,
  MAX_VOTES,
  defaultSchedule,
  nextOpensAt,
  parseSwapLink,
  phaseOf,
  rankByPoints,
  seededShuffle,
  type RoundDates,
  type SwapPhase,
} from "./swapRules";

/**
 * Song swap (2026-12-21): everything that touches the swap_* tables.
 * See the schema comment above swapPrompts for the game itself and
 * swapRules.ts for the rules. Who added which song stays private until
 * a round's results are out: every viewer-facing builder below checks
 * the phase before it puts a name next to a song.
 */

export type SwapResult<T = object> = ({ ok: true } & T) | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

/* ---------- rounds ---------- */

/** Test rounds count only while song swap is still hidden; after launch
 * they drop out of every public list (Admin still shows them). */
function showTests(includeTests?: boolean) {
  return includeTests ?? !SONG_SWAP_PUBLIC;
}

export async function listRounds(clubId: number, includeTests?: boolean): Promise<SwapRound[]> {
  const db = getDb();
  const where = showTests(includeTests)
    ? eq(swapRounds.clubId, clubId)
    : and(eq(swapRounds.clubId, clubId), eq(swapRounds.isTest, false));
  return db.select().from(swapRounds).where(where).orderBy(desc(swapRounds.opensAt));
}

export async function getRoundByNum(clubId: number, num: number): Promise<SwapRound | null> {
  const db = getDb();
  const [row] = await db
    .select()
    .from(swapRounds)
    .where(and(eq(swapRounds.clubId, clubId), eq(swapRounds.num, num)))
    .limit(1);
  return row ?? null;
}

export async function getRoundById(id: number): Promise<SwapRound | null> {
  const db = getDb();
  const [row] = await db.select().from(swapRounds).where(eq(swapRounds.id, id)).limit(1);
  return row ?? null;
}

/** The round /swap leads with: the earliest one that hasn't finished
 * (an open round, or the next one waiting out its break), else the
 * most recent reveal. */
export async function getCurrentRound(clubId: number, includeTests?: boolean): Promise<SwapRound | null> {
  const db = getDb();
  const base = showTests(includeTests)
    ? eq(swapRounds.clubId, clubId)
    : and(eq(swapRounds.clubId, clubId), eq(swapRounds.isTest, false));
  const [live] = await db
    .select()
    .from(swapRounds)
    .where(and(base, gt(swapRounds.closesAt, new Date())))
    .orderBy(asc(swapRounds.opensAt))
    .limit(1);
  if (live) return live;
  const [last] = await db.select().from(swapRounds).where(base).orderBy(desc(swapRounds.closesAt)).limit(1);
  return last ?? null;
}

async function nextNum(clubId: number, isTest: boolean): Promise<number> {
  const db = getDb();
  const [row] = await db
    .select({ n: isTest ? sql<number>`coalesce(min(${swapRounds.num}), 0)` : sql<number>`coalesce(max(${swapRounds.num}), 0)` })
    .from(swapRounds)
    .where(and(eq(swapRounds.clubId, clubId), eq(swapRounds.isTest, isTest)));
  const n = Number(row?.n ?? 0);
  return isTest ? Math.min(n, 0) - 1 : n + 1;
}

/** A random loved prompt no real round has used yet (falls back to any
 * loved prompt once they've all been used). */
export async function pickRandomPrompt(clubId: number): Promise<string | null> {
  const db = getDb();
  const loved = await db
    .select({ text: swapPrompts.text })
    .from(swapPrompts)
    .where(and(eq(swapPrompts.clubId, clubId), eq(swapPrompts.status, "love")));
  if (loved.length === 0) return null;
  const used = new Set(
    (
      await db
        .select({ prompt: swapRounds.prompt })
        .from(swapRounds)
        .where(and(eq(swapRounds.clubId, clubId), eq(swapRounds.isTest, false)))
    ).map((r) => r.prompt.trim().toLowerCase())
  );
  const fresh = loved.filter((p) => !used.has(p.text.trim().toLowerCase()));
  const pool = fresh.length ? fresh : loved;
  return pool[Math.floor(Math.random() * pool.length)].text;
}

export async function createRound(
  clubId: number,
  input: { prompt?: string | null; isTest: boolean; dates: RoundDates }
): Promise<SwapResult<{ round: SwapRound }>> {
  const prompt = input.prompt?.trim() || (await pickRandomPrompt(clubId));
  if (!prompt) return fail(400, "Add a loved prompt first, or type one for this round.");
  const db = getDb();
  const num = await nextNum(clubId, input.isTest);
  const [round] = await db
    .insert(swapRounds)
    .values({ clubId, num, prompt: prompt.slice(0, 140), isTest: input.isTest, ...input.dates })
    .onConflictDoNothing()
    .returning();
  if (!round) return fail(409, "Someone just made a round with that number. Try again.");
  return { ok: true, round };
}

/** After a real round's reveal, the next one is lined up on its own:
 * opens half a week later with a random loved prompt, which Jacob can
 * swap in Admin during the break. Safe to call often. */
export async function ensureNextRound(clubId: number): Promise<SwapRound | null> {
  const db = getDb();
  const [latest] = await db
    .select()
    .from(swapRounds)
    .where(and(eq(swapRounds.clubId, clubId), eq(swapRounds.isTest, false)))
    .orderBy(desc(swapRounds.num))
    .limit(1);
  if (!latest || phaseOf(latest) !== "results") return null;
  const result = await createRound(clubId, {
    isTest: false,
    dates: defaultSchedule(nextOpensAt(latest.closesAt)),
  });
  return result.ok ? result.round : null;
}

export async function updateRound(
  id: number,
  patch: Partial<Pick<SwapRound, "prompt" | "opensAt" | "votingAt" | "closesAt">>
): Promise<void> {
  const db = getDb();
  await db.update(swapRounds).set(patch).where(eq(swapRounds.id, id));
}

export async function deleteRound(id: number): Promise<void> {
  await getDb().delete(swapRounds).where(eq(swapRounds.id, id));
}

/* ---------- players ---------- */

export async function isBlocked(memberId: number): Promise<boolean> {
  const db = getDb();
  const [row] = await db.select().from(swapBlocked).where(eq(swapBlocked.memberId, memberId)).limit(1);
  return !!row;
}

export async function setBlocked(clubId: number, memberId: number, blocked: boolean): Promise<void> {
  const db = getDb();
  if (blocked) {
    await db.insert(swapBlocked).values({ clubId, memberId }).onConflictDoNothing();
  } else {
    await db.delete(swapBlocked).where(eq(swapBlocked.memberId, memberId));
  }
}

export async function listBlocked(clubId: number) {
  const db = getDb();
  return db
    .select({ memberId: swapBlocked.memberId, name: members.name, email: members.email })
    .from(swapBlocked)
    .innerJoin(members, eq(members.id, swapBlocked.memberId))
    .where(eq(swapBlocked.clubId, clubId));
}

/* ---------- songs ---------- */

export type SongInput = {
  link?: string;
  /** From the search box: a Spotify result the player picked. */
  spotifyId?: string;
  title?: string;
  artist?: string;
};

type ResolvedSong = { title: string; artist: string; link: string | null; spotifyUri: string | null; artworkUrl: string | null };

/** Turns a search pick or a pasted link into a song. Spotify links and
 * picks resolve exactly; Apple Music through Apple's lookup; anything
 * else (YouTube…) needs the title and artist typed in. Then Spotify is
 * searched for a playable match so the song can join the playlist. */
async function resolveSong(club: Club, input: SongInput): Promise<SwapResult<{ song: ResolvedSong }>> {
  const token = await getSpotifyAccessToken(club);
  const typedTitle = input.title?.trim().slice(0, 200) ?? "";
  const typedArtist = input.artist?.trim().slice(0, 200) ?? "";

  let link: string | null = null;
  let spotifyId: string | null = input.spotifyId && /^[A-Za-z0-9]{22}$/.test(input.spotifyId) ? input.spotifyId : null;
  let title = typedTitle;
  let artist = typedArtist;
  let artworkUrl: string | null = null;

  if (input.link?.trim()) {
    const parsed = parseSwapLink(input.link);
    if (!parsed) return fail(400, "That link doesn't look right. Try pasting it again.");
    link = input.link.trim().slice(0, 500);
    if (parsed.kind === "spotify") spotifyId = parsed.trackId;
    if (parsed.kind === "apple") {
      const apple = await resolveAppleMusicTrack(link).catch(() => null);
      if (apple) {
        title = title || apple.title;
        artist = artist || apple.artist;
        artworkUrl = apple.artworkUrl;
      }
    }
  }

  let spotifyUri: string | null = null;
  if (spotifyId && token) {
    const track = await getSpotifyTrackById(token, spotifyId);
    if (track) {
      title = track.title;
      artist = track.artist;
      artworkUrl = track.artworkUrl ?? artworkUrl;
      spotifyUri = track.uri;
      link = link ?? `https://open.spotify.com/track/${spotifyId}`;
    }
  }
  if (!title || !artist) {
    return fail(400, "We couldn't read that link. Add the title and artist yourself.");
  }
  if (!spotifyUri && token) {
    const match = await searchSpotifyTrack(token, title, artist);
    if (match) {
      spotifyUri = match.uri;
      artworkUrl = artworkUrl ?? match.artworkUrl;
    }
  }
  return { ok: true, song: { title, artist, link, spotifyUri, artworkUrl } };
}

async function canPlay(club: Club, member: Member | null): Promise<SwapResult> {
  if (!member || member.clubId !== club.id) return fail(401, "Sign in to play.");
  if (await isBlocked(member.id)) return fail(403, "You've been taken out of song swap. Ask Jacob if that's a mistake.");
  return { ok: true };
}

export async function submitEntry(
  club: Club,
  member: Member | null,
  roundId: number,
  input: SongInput
): Promise<SwapResult<{ mode: "added" | "swapped" }>> {
  const allowed = await canPlay(club, member);
  if (!allowed.ok) return allowed;
  const round = await getRoundById(roundId);
  if (!round || round.clubId !== club.id) return fail(404, "That round doesn't exist.");
  if (phaseOf(round) !== "submitting") return fail(409, "This round isn't taking songs right now.");

  const resolved = await resolveSong(club, input);
  if (!resolved.ok) return resolved;

  const db = getDb();
  const values = { ...resolved.song, updatedAt: new Date() };
  const [existing] = await db
    .select({ id: swapEntries.id })
    .from(swapEntries)
    .where(and(eq(swapEntries.roundId, round.id), eq(swapEntries.memberId, member!.id)))
    .limit(1);
  await db
    .insert(swapEntries)
    .values({ roundId: round.id, memberId: member!.id, ...values })
    .onConflictDoUpdate({ target: [swapEntries.roundId, swapEntries.memberId], set: values });
  return { ok: true, mode: existing ? "swapped" : "added" };
}

export async function withdrawEntry(club: Club, member: Member | null, roundId: number): Promise<SwapResult> {
  const allowed = await canPlay(club, member);
  if (!allowed.ok) return allowed;
  const round = await getRoundById(roundId);
  if (!round || round.clubId !== club.id) return fail(404, "That round doesn't exist.");
  if (phaseOf(round) !== "submitting") return fail(409, "Songs are locked in for this round.");
  await getDb()
    .delete(swapEntries)
    .where(and(eq(swapEntries.roundId, round.id), eq(swapEntries.memberId, member!.id)));
  return { ok: true };
}

/** Admin only: takes a song out of a round, whatever the phase. Its
 * votes and comments go with it. */
export async function removeEntry(entryId: number): Promise<void> {
  await getDb().delete(swapEntries).where(eq(swapEntries.id, entryId));
}

async function entryInVotingRound(club: Club, entryId: number) {
  const db = getDb();
  const [row] = await db
    .select({ entry: swapEntries, round: swapRounds })
    .from(swapEntries)
    .innerJoin(swapRounds, eq(swapRounds.id, swapEntries.roundId))
    .where(eq(swapEntries.id, entryId))
    .limit(1);
  if (!row || row.round.clubId !== club.id) return fail(404, "That song isn't in a round.");
  if (phaseOf(row.round) !== "voting") return fail(409, "Voting isn't open for this round.");
  return { ok: true as const, ...row };
}

export async function setVote(
  club: Club,
  member: Member | null,
  entryId: number,
  on: boolean
): Promise<SwapResult<{ votesLeft: number }>> {
  const allowed = await canPlay(club, member);
  if (!allowed.ok) return allowed;
  const found = await entryInVotingRound(club, entryId);
  if (!found.ok) return found;
  if (found.entry.memberId === member!.id) return fail(400, "You can't vote for your own song.");

  const db = getDb();
  const mine = and(eq(swapVotes.roundId, found.round.id), eq(swapVotes.voterId, member!.id));
  if (on) {
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(swapVotes).where(mine);
    if (n >= MAX_VOTES) return fail(409, `You've used all ${MAX_VOTES} votes. Take one back first.`);
    await db
      .insert(swapVotes)
      .values({ roundId: found.round.id, entryId, voterId: member!.id })
      .onConflictDoNothing();
  } else {
    await db.delete(swapVotes).where(and(eq(swapVotes.entryId, entryId), eq(swapVotes.voterId, member!.id)));
  }
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(swapVotes).where(mine);
  return { ok: true, votesLeft: Math.max(0, MAX_VOTES - n) };
}

export async function setComment(
  club: Club,
  member: Member | null,
  entryId: number,
  text: string
): Promise<SwapResult> {
  const allowed = await canPlay(club, member);
  if (!allowed.ok) return allowed;
  const found = await entryInVotingRound(club, entryId);
  if (!found.ok) return found;
  const db = getDb();
  const clean = text.trim().slice(0, MAX_COMMENT);
  if (!clean) {
    await db.delete(swapComments).where(and(eq(swapComments.entryId, entryId), eq(swapComments.memberId, member!.id)));
    return { ok: true };
  }
  await db
    .insert(swapComments)
    .values({ roundId: found.round.id, entryId, memberId: member!.id, text: clean })
    .onConflictDoUpdate({ target: [swapComments.entryId, swapComments.memberId], set: { text: clean, createdAt: new Date() } });
  return { ok: true };
}

/* ---------- what a viewer sees ---------- */

export type SwapSongView = {
  id: number;
  title: string;
  artist: string;
  link: string | null;
  spotifyUri: string | null;
  artworkUrl: string | null;
  mine: boolean;
  myVote: boolean;
  myComment: string;
};

export type SwapResultView = SwapSongView & {
  rank: number;
  points: number;
  by: { name: string; slug: string | null };
  comments: { name: string; slug: string | null; text: string }[];
};

export type SwapRoundView = {
  round: Pick<SwapRound, "id" | "num" | "prompt" | "isTest" | "opensAt" | "votingAt" | "closesAt" | "spotifyUrl">;
  phase: SwapPhase;
  songCount: number;
  /** Submitting: the viewer's own song. */
  myEntry: Pick<SwapSongView, "title" | "artist" | "link" | "artworkUrl"> | null;
  /** Voting: every song, shuffled, no names. */
  songs: SwapSongView[];
  votesLeft: number;
  /** Results: ranked, with names and comments. */
  results: SwapResultView[];
};

function displayName(m: { name: string | null }) {
  return m.name?.trim() || "someone";
}

export async function getRoundView(round: SwapRound, viewer: Member | null): Promise<SwapRoundView> {
  const db = getDb();
  const phase = phaseOf(round);
  const rows = await db.select().from(swapEntries).where(eq(swapEntries.roundId, round.id)).orderBy(asc(swapEntries.id));
  const view: SwapRoundView = {
    round: {
      id: round.id,
      num: round.num,
      // The prompt stays a surprise until the round opens.
      prompt: phase === "upcoming" ? "" : round.prompt,
      isTest: round.isTest,
      opensAt: round.opensAt,
      votingAt: round.votingAt,
      closesAt: round.closesAt,
      spotifyUrl: phase === "voting" || phase === "results" ? round.spotifyUrl : null,
    },
    phase,
    songCount: rows.length,
    myEntry: null,
    songs: [],
    votesLeft: MAX_VOTES,
    results: [],
  };
  const mine = viewer ? rows.find((r) => r.memberId === viewer.id) : undefined;
  if (mine) view.myEntry = { title: mine.title, artist: mine.artist, link: mine.link, artworkUrl: mine.artworkUrl };
  if (phase === "upcoming" || phase === "submitting") return view;

  const ids = rows.map((r) => r.id);
  const votes = ids.length ? await db.select().from(swapVotes).where(inArray(swapVotes.entryId, ids)) : [];
  const comments = ids.length
    ? await db
        .select({ c: swapComments, name: members.name, slug: members.slug })
        .from(swapComments)
        .innerJoin(members, eq(members.id, swapComments.memberId))
        .where(inArray(swapComments.entryId, ids))
        .orderBy(asc(swapComments.createdAt))
    : [];
  const base = (r: (typeof rows)[number]): SwapSongView => ({
    id: r.id,
    title: r.title,
    artist: r.artist,
    link: r.link,
    spotifyUri: r.spotifyUri,
    artworkUrl: r.artworkUrl,
    mine: !!viewer && r.memberId === viewer.id,
    myVote: !!viewer && votes.some((v) => v.entryId === r.id && v.voterId === viewer.id),
    myComment: (viewer && comments.find((c) => c.c.entryId === r.id && c.c.memberId === viewer.id)?.c.text) || "",
  });

  if (phase === "voting") {
    view.songs = seededShuffle(rows, round.id).map(base);
    if (viewer) view.votesLeft = Math.max(0, MAX_VOTES - votes.filter((v) => v.voterId === viewer.id).length);
    return view;
  }

  const people = ids.length
    ? await db
        .select({ id: members.id, name: members.name, slug: members.slug })
        .from(members)
        .where(inArray(members.id, rows.map((r) => r.memberId)))
    : [];
  view.results = rankByPoints(
    rows.map((r) => {
      const who = people.find((p) => p.id === r.memberId);
      return {
        ...base(r),
        points: votes.filter((v) => v.entryId === r.id).length,
        by: { name: who ? displayName(who) : "someone", slug: who?.slug ?? null },
        comments: comments
          .filter((c) => c.c.entryId === r.id)
          .map((c) => ({ name: displayName(c), slug: c.slug, text: c.c.text })),
      };
    })
  );
  return view;
}

/* ---------- profiles ---------- */

export type SwapProfile = {
  roundsPlayed: number;
  wins: number;
  songs: { roundNum: number; prompt: string; title: string; artist: string; spotifyUri: string | null; artworkUrl: string | null; rank: number; of: number; points: number }[];
};

/** A player's finished real rounds: every song they swapped, where it
 * finished, and how many rounds they've won (ties count). */
export async function getSwapProfile(memberId: number): Promise<SwapProfile> {
  const db = getDb();
  const theirs = await db
    .select({ round: swapRounds })
    .from(swapEntries)
    .innerJoin(swapRounds, eq(swapRounds.id, swapEntries.roundId))
    .where(and(eq(swapEntries.memberId, memberId), eq(swapRounds.isTest, false)));
  const done = theirs.map((t) => t.round).filter((r) => phaseOf(r) === "results");
  if (done.length === 0) return { roundsPlayed: 0, wins: 0, songs: [] };

  const roundIds = done.map((r) => r.id);
  const all = await db.select().from(swapEntries).where(inArray(swapEntries.roundId, roundIds));
  const votes = await db
    .select({ entryId: swapVotes.entryId })
    .from(swapVotes)
    .where(inArray(swapVotes.roundId, roundIds));
  const songs = done
    .sort((a, b) => b.closesAt.getTime() - a.closesAt.getTime())
    .map((round) => {
      const ranked = rankByPoints(
        all
          .filter((e) => e.roundId === round.id)
          .sort((a, b) => a.id - b.id)
          .map((e) => ({ e, points: votes.filter((v) => v.entryId === e.id).length }))
      );
      const me = ranked.find((x) => x.e.memberId === memberId)!;
      return {
        roundNum: round.num,
        prompt: round.prompt,
        title: me.e.title,
        artist: me.e.artist,
        spotifyUri: me.e.spotifyUri,
        artworkUrl: me.e.artworkUrl,
        rank: me.rank,
        of: ranked.length,
        points: me.points,
      };
    });
  return { roundsPlayed: songs.length, wins: songs.filter((s) => s.rank === 1).length, songs };
}

/* ---------- prompts (Admin) ---------- */

export async function listPrompts(clubId: number): Promise<SwapPrompt[]> {
  return getDb().select().from(swapPrompts).where(eq(swapPrompts.clubId, clubId)).orderBy(desc(swapPrompts.createdAt));
}

export async function addPrompts(clubId: number, texts: string[], status: SwapPrompt["status"] = "love"): Promise<number> {
  if (texts.length === 0) return 0;
  const added = await getDb()
    .insert(swapPrompts)
    .values(texts.map((text) => ({ clubId, text, status })))
    .onConflictDoNothing()
    .returning({ id: swapPrompts.id });
  return added.length;
}

export async function updatePrompt(id: number, clubId: number, patch: Partial<Pick<SwapPrompt, "status" | "text" | "kind">>) {
  await getDb()
    .update(swapPrompts)
    .set(patch)
    .where(and(eq(swapPrompts.id, id), eq(swapPrompts.clubId, clubId)));
}

export async function deletePrompt(id: number, clubId: number) {
  await getDb().delete(swapPrompts).where(and(eq(swapPrompts.id, id), eq(swapPrompts.clubId, clubId)));
}

/** Every round with its songs and who added them, for Admin only. */
export async function listRoundsForAdmin(clubId: number) {
  const db = getDb();
  const rounds = await listRounds(clubId, true);
  const ids = rounds.map((r) => r.id);
  const entries = ids.length
    ? await db
        .select({ e: swapEntries, name: members.name, email: members.email })
        .from(swapEntries)
        .innerJoin(members, eq(members.id, swapEntries.memberId))
        .where(inArray(swapEntries.roundId, ids))
    : [];
  const votes = ids.length
    ? await db
        .select({ roundId: swapVotes.roundId, voterId: swapVotes.voterId })
        .from(swapVotes)
        .where(inArray(swapVotes.roundId, ids))
    : [];
  return rounds.map((r) => ({
    ...r,
    phase: phaseOf(r),
    voters: new Set(votes.filter((v) => v.roundId === r.id).map((v) => v.voterId)).size,
    entries: entries
      .filter((x) => x.e.roundId === r.id)
      .map((x) => ({ id: x.e.id, memberId: x.e.memberId, who: x.name || x.email || "someone", title: x.e.title, artist: x.e.artist })),
  }));
}

/* ---------- playlist + messages ---------- */

/** Builds the round's Spotify playlist on the club's connected account,
 * in the same shuffled order players see while voting, with a cover
 * made like the drop covers (song art + round number). Returns null
 * when Spotify isn't connected or nothing could be added. */
export async function buildRoundPlaylist(club: Club, round: SwapRound): Promise<{ url: string; matched: number; total: number } | null> {
  const db = getDb();
  const token = await getSpotifyAccessToken(club);
  if (!token) return null;
  const rows = seededShuffle(
    await db.select().from(swapEntries).where(eq(swapEntries.roundId, round.id)).orderBy(asc(swapEntries.id)),
    round.id
  );
  if (rows.length === 0) return null;

  const uris: string[] = [];
  for (const r of rows) {
    let uri = r.spotifyUri;
    if (!uri) {
      const match = await searchSpotifyTrack(token, r.title, r.artist);
      if (match) {
        uri = match.uri;
        await db
          .update(swapEntries)
          .set({ spotifyUri: match.uri, artworkUrl: r.artworkUrl ?? match.artworkUrl })
          .where(eq(swapEntries.id, r.id));
      }
    }
    if (uri) uris.push(uri);
  }
  if (uris.length === 0) return null;

  const label = round.isTest ? `song swap test ${Math.abs(round.num)}` : `song swap ${round.num}`;
  const playlist = await createSpotifyPlaylist(token, `${label}: ${round.prompt}`.toLowerCase().slice(0, 100), `${round.prompt} · project music club`);
  if (!playlist) return null;
  if (!(await addTracksToPlaylist(token, playlist.id, uris))) return null;
  const cover = await buildDropCoverJpegBase64(rows.map((r) => r.artworkUrl), Math.abs(round.num));
  if (cover) await uploadPlaylistCover(token, playlist.id, cover);

  await db
    .update(swapRounds)
    .set({ spotifyUrl: playlist.url, playlistBuiltAt: new Date() })
    .where(eq(swapRounds.id, round.id));
  return { url: playlist.url, matched: uris.length, total: rows.length };
}

function messageFor(round: SwapRound, kind: "open" | "voting") {
  const page = siteUrl("/swap");
  if (kind === "open") {
    return {
      sms: `Song swap round ${round.num} is open: "${round.prompt}". Add your song: ${page}\nReply STOP to unsubscribe.`,
      subject: `song swap ${round.num} is open`,
      html: `<p>Song swap round ${round.num} is open.</p><p><strong>${escapeHtml(round.prompt)}</strong></p><p>Pick one song that fits and add it here: <a href="${page}">${page}</a></p>`,
    };
  }
  return {
    sms: `Song swap round ${round.num} voting is open. Listen and pick your 3 favorites: ${page}\nReply STOP to unsubscribe.`,
    subject: `song swap ${round.num}: time to vote`,
    html: `<p>Voting is open for song swap round ${round.num}: <strong>${escapeHtml(round.prompt)}</strong></p><p>Listen to the playlist and pick your 3 favorites: <a href="${page}">${page}</a></p>`,
  };
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** One text/email per opted-in member (same people the drop releases
 * reach). Marks the round first so a crash or a second cron run can't
 * send twice. */
export async function notifyRound(club: Club, round: SwapRound, kind: "open" | "voting") {
  const db = getDb();
  const col = kind === "open" ? swapRounds.openNotifiedAt : swapRounds.votingNotifiedAt;
  const claimed = await db
    .update(swapRounds)
    .set(kind === "open" ? { openNotifiedAt: new Date() } : { votingNotifiedAt: new Date() })
    .where(and(eq(swapRounds.id, round.id), sql`${col} is null`))
    .returning({ id: swapRounds.id });
  if (claimed.length === 0) return { sent: 0, errors: [] as string[], skipped: true };

  const msg = messageFor(round, kind);
  const active = await db
    .select()
    .from(members)
    .where(
      and(
        eq(members.clubId, club.id),
        eq(members.optedOut, false),
        or(eq(members.wantsText, true), eq(members.wantsEmail, true))
      )
    );
  const blocked = new Set((await listBlocked(club.id)).map((b) => b.memberId));
  let sent = 0;
  const errors: string[] = [];
  for (const m of active) {
    if (blocked.has(m.id)) continue;
    try {
      if (m.wantsText && m.phone) await sendSms(m.phone, msg.sms);
      if (m.wantsEmail && m.email) await sendEmail(m.email, msg.subject, msg.html);
      sent += 1;
    } catch (err) {
      errors.push(`${m.id}: ${(err as Error).message}`);
    }
  }
  return { sent, errors, skipped: false };
}

/** The daily cron's song swap step (src/app/api/cron/drops): line up
 * the next round, build the playlist once voting opens, and send the
 * "round open" / "voting open" messages. Messages only go out once
 * song swap is public, and never for test rounds. */
export async function swapCronTick(club: Club) {
  const out: Record<string, unknown> = {};
  const created = await ensureNextRound(club.id);
  if (created) out.created = created.num;

  const db = getDb();
  const live = await db
    .select()
    .from(swapRounds)
    .where(and(eq(swapRounds.clubId, club.id), gt(swapRounds.closesAt, new Date())));
  for (const round of live) {
    const phase = phaseOf(round);
    if (phase === "voting" && !round.playlistBuiltAt) {
      out[`playlist${round.num}`] = (await buildRoundPlaylist(club, round))?.url ?? "not built";
    }
    if (!SONG_SWAP_PUBLIC || round.isTest) continue;
    if (phase === "submitting" && !round.openNotifiedAt) out[`open${round.num}`] = await notifyRound(club, round, "open");
    if (phase === "voting" && !round.votingNotifiedAt) {
      // A round that opened between two cron runs straight into voting
      // skips its "open" message: it would only confuse people.
      if (!round.openNotifiedAt) await updateRoundFlag(round.id);
      out[`voting${round.num}`] = await notifyRound(club, round, "voting");
    }
  }
  return out;
}

async function updateRoundFlag(id: number) {
  await getDb().update(swapRounds).set({ openNotifiedAt: new Date() }).where(eq(swapRounds.id, id));
}
