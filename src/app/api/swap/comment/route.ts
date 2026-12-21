import { NextResponse } from "next/server";
import { getDefaultClub } from "@/lib/club";
import { getSessionMember } from "@/lib/memberSession";
import { setComment } from "@/lib/swap";

/** Song swap: write, change or clear (empty text) your comment on a
 * song. Written while voting, shown with your name at the reveal. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { entryId?: number; text?: string } | null;
  if (!body || !Number.isInteger(body.entryId) || typeof body.text !== "string") {
    return NextResponse.json({ error: "entryId and text required" }, { status: 400 });
  }
  const [club, member] = await Promise.all([getDefaultClub(), getSessionMember()]);
  const result = await setComment(club, member, body.entryId!, body.text);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ ok: true });
}
