import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import {
  addPrompts,
  buildRoundPlaylist,
  createRound,
  deletePrompt,
  deleteRound,
  getRoundById,
  notifyRound,
  pickRandomPrompt,
  removeEntry,
  setBlocked,
  updatePrompt,
  updateRound,
} from "@/lib/swap";
import { datesInOrder, defaultSchedule, parsePromptLines } from "@/lib/swapRules";

/**
 * Admin → Song swap: one endpoint, one `action` per button. Admin only
 * (same isAdmin gate as the rest of /admin).
 */
type Body = {
  action?: string;
  id?: number;
  text?: string;
  status?: string;
  kind?: string;
  prompt?: string;
  isTest?: boolean;
  opensAt?: string;
  votingAt?: string;
  closesAt?: string;
  memberId?: number;
  blocked?: boolean;
  kindOfMessage?: "open" | "voting";
};

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const date = (s: unknown) => (typeof s === "string" && s ? new Date(s) : null);

export async function POST(request: Request) {
  const admin = await requireAdminSession();
  if (!admin) return bad("Not logged in", 401);
  const club = await getDefaultClub();
  const b = ((await request.json().catch(() => null)) ?? {}) as Body;
  const id = Number.isInteger(b.id) ? b.id! : null;

  try {
    switch (b.action) {
      case "addPrompts": {
        const added = await addPrompts(club.id, parsePromptLines(b.text ?? ""));
        return NextResponse.json({ ok: true, added });
      }
      case "setPrompt": {
        if (!id) return bad("id required");
        const status = b.status === "love" || b.status === "maybe" || b.status === "pass" ? b.status : undefined;
        const text = typeof b.text === "string" && b.text.trim() ? b.text.trim().slice(0, 140) : undefined;
        await updatePrompt(id, club.id, { status, text });
        return NextResponse.json({ ok: true });
      }
      case "deletePrompt":
        if (!id) return bad("id required");
        await deletePrompt(id, club.id);
        return NextResponse.json({ ok: true });
      case "randomPrompt":
        return NextResponse.json({ ok: true, prompt: await pickRandomPrompt(club.id) });
      case "createRound": {
        const opensAt = date(b.opensAt) ?? new Date();
        const dates = {
          ...defaultSchedule(opensAt),
          ...(date(b.votingAt) ? { votingAt: date(b.votingAt)! } : {}),
          ...(date(b.closesAt) ? { closesAt: date(b.closesAt)! } : {}),
        };
        if (!datesInOrder(dates)) return bad("Dates must go: opens, then voting, then results.");
        const result = await createRound(club.id, { prompt: b.prompt, isTest: !!b.isTest, dates });
        if (!result.ok) return bad(result.error, result.status);
        return NextResponse.json({ ok: true, num: result.round.num });
      }
      case "updateRound": {
        if (!id) return bad("id required");
        const round = await getRoundById(id);
        if (!round || round.clubId !== club.id) return bad("No such round", 404);
        const next = {
          opensAt: date(b.opensAt) ?? round.opensAt,
          votingAt: date(b.votingAt) ?? round.votingAt,
          closesAt: date(b.closesAt) ?? round.closesAt,
        };
        if (!datesInOrder(next)) return bad("Dates must go: opens, then voting, then results.");
        const prompt = typeof b.prompt === "string" && b.prompt.trim() ? b.prompt.trim().slice(0, 140) : undefined;
        await updateRound(id, { ...next, ...(prompt ? { prompt } : {}) });
        return NextResponse.json({ ok: true });
      }
      case "deleteRound": {
        if (!id) return bad("id required");
        const round = await getRoundById(id);
        if (!round || round.clubId !== club.id) return bad("No such round", 404);
        await deleteRound(id);
        return NextResponse.json({ ok: true });
      }
      case "removeEntry":
        if (!id) return bad("id required");
        await removeEntry(id);
        return NextResponse.json({ ok: true });
      case "block":
        if (!Number.isInteger(b.memberId)) return bad("memberId required");
        await setBlocked(club.id, b.memberId!, b.blocked !== false);
        return NextResponse.json({ ok: true });
      case "buildPlaylist": {
        if (!id) return bad("id required");
        const round = await getRoundById(id);
        if (!round || round.clubId !== club.id) return bad("No such round", 404);
        const built = await buildRoundPlaylist(club, round);
        if (!built) return bad("Couldn't build it. Is Spotify connected in Settings, and does the round have songs?", 502);
        return NextResponse.json({ ok: true, ...built });
      }
      case "notify": {
        if (!id || (b.kindOfMessage !== "open" && b.kindOfMessage !== "voting")) return bad("id and kindOfMessage required");
        const round = await getRoundById(id);
        if (!round || round.clubId !== club.id) return bad("No such round", 404);
        const result = await notifyRound(club, round, b.kindOfMessage);
        return NextResponse.json({ ok: true, ...result });
      }
      default:
        return bad("Unknown action");
    }
  } catch (err) {
    console.error("[admin/swap]", b.action, err);
    return bad("That didn't work. Try again.", 500);
  }
}
