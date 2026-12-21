import { NextResponse } from "next/server";
import { getDefaultClub } from "@/lib/club";
import { getSessionMember } from "@/lib/memberSession";
import { submitEntry, withdrawEntry } from "@/lib/swap";

/** Song swap: add or swap your song for a round (POST), or take it
 * back (DELETE). Only while the round is taking songs. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    roundId?: number;
    link?: string;
    spotifyId?: string;
    title?: string;
    artist?: string;
  } | null;
  if (!body || !Number.isInteger(body.roundId)) return NextResponse.json({ error: "roundId required" }, { status: 400 });
  if (!body.link?.trim() && !body.spotifyId) {
    return NextResponse.json({ error: "Pick a song from search or paste a link." }, { status: 400 });
  }
  const [club, member] = await Promise.all([getDefaultClub(), getSessionMember()]);
  const result = await submitEntry(club, member, body.roundId!, {
    link: typeof body.link === "string" ? body.link : undefined,
    spotifyId: typeof body.spotifyId === "string" ? body.spotifyId : undefined,
    title: typeof body.title === "string" ? body.title : undefined,
    artist: typeof body.artist === "string" ? body.artist : undefined,
  });
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, mode: result.mode });
}

export async function DELETE(request: Request) {
  const body = (await request.json().catch(() => null)) as { roundId?: number } | null;
  if (!body || !Number.isInteger(body.roundId)) return NextResponse.json({ error: "roundId required" }, { status: 400 });
  const [club, member] = await Promise.all([getDefaultClub(), getSessionMember()]);
  const result = await withdrawEntry(club, member, body.roundId!);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
