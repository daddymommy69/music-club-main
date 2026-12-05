import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { drops, songs } from "@/db/schema";
import { getSessionMember } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { getOpenDrop } from "@/lib/room";
import { findDuplicateInDrop } from "@/lib/duplicateCheck";

/**
 * Add a song that's already on the site to the open drop, as a Curator
 * Pick (2026-12-04 — see claude/next-build.md). Used by the curator-only
 * "Add" button on Browse's "This site" tab, artist pages and user
 * profiles, where the song is an existing `songs` row from an earlier
 * drop rather than a fresh Spotify search result.
 *
 * Copies title/artist/artwork/links from that row, so there's no
 * second lookup and nothing that can fail on Odesli or Spotify. Credit
 * goes to the curator clicking Add, same as /api/room/picks/spotify,
 * with the same "warn, don't block" duplicate check.
 */
export async function POST(request: Request) {
  const curator = await getSessionMember();
  if (!curator || !curator.isCurator) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }

  const body = (await request.json().catch(() => null)) as { songId?: number; force?: boolean } | null;
  const songId = Number(body?.songId);
  if (!Number.isInteger(songId) || songId <= 0) {
    return NextResponse.json({ error: "That didn't come through right — try again." }, { status: 400 });
  }
  const force = !!body?.force;

  const club = await getDefaultClub();
  if (curator.clubId !== club.id) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }

  const drop = await getOpenDrop(club);
  if (!drop) {
    return NextResponse.json({ error: "No drop in progress right now." }, { status: 400 });
  }

  const db = getDb();
  const [source] = await db
    .select({
      title: songs.title,
      artist: songs.artist,
      artworkUrl: songs.artworkUrl,
      sourceUrl: songs.sourceUrl,
      spotifyUri: songs.spotifyUri,
    })
    .from(songs)
    .innerJoin(drops, eq(drops.id, songs.dropId))
    .where(and(eq(songs.id, songId), eq(drops.clubId, club.id)))
    .limit(1);
  if (!source) {
    return NextResponse.json({ error: "Couldn't find that song anymore." }, { status: 404 });
  }

  if (!force) {
    const duplicate = await findDuplicateInDrop({
      clubId: club.id,
      dropNum: drop.num,
      dropId: drop.id,
      link: source.sourceUrl ?? source.spotifyUri ?? "",
      title: source.title,
      artist: source.artist,
    });
    if (duplicate) {
      return NextResponse.json({
        duplicate: true,
        existing: { title: duplicate.title, artist: duplicate.artist },
      });
    }
  }

  const [created] = await db
    .insert(songs)
    .values({
      dropId: drop.id,
      title: source.title,
      artist: source.artist,
      artworkUrl: source.artworkUrl,
      sourceUrl: source.sourceUrl,
      spotifyUri: source.spotifyUri,
      submittedBy: null,
      curatorCredit: curator.name,
      curatorId: curator.id,
    })
    .returning();

  return NextResponse.json({ ok: true, song: created });
}
