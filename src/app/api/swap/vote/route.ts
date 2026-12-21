import { NextResponse } from "next/server";
import { getDefaultClub } from "@/lib/club";
import { getSessionMember } from "@/lib/memberSession";
import { setVote } from "@/lib/swap";

/** Song swap: give (on: true) or take back (on: false) one of your 3
 * votes. Never on your own song; only while voting is open. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { entryId?: number; on?: boolean } | null;
  if (!body || !Number.isInteger(body.entryId) || typeof body.on !== "boolean") {
    return NextResponse.json({ error: "entryId and on required" }, { status: 400 });
  }
  const [club, member] = await Promise.all([getDefaultClub(), getSessionMember()]);
  const result = await setVote(club, member, body.entryId!, body.on);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true, votesLeft: result.votesLeft });
}
