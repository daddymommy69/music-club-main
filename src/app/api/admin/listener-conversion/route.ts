import { NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { planListenerConversion, runListenerConversion } from "@/lib/listenerConversion";

/**
 * Admin-only "move old Listener Picks onto their drops" (2026-12-04 —
 * see src/lib/listenerConversion.ts). GET is the dry run and changes
 * nothing. POST carries the move out. Behind the same admin-session gate
 * as every other /admin tool, reached from ListenerConversionCard on
 * /admin.
 */
export async function GET() {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  const club = await getDefaultClub();
  if (admin.clubId !== club.id) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  const plan = await planListenerConversion(club);
  return NextResponse.json({ ok: true, plan });
}

export async function POST() {
  const admin = await requireAdminSession();
  if (!admin) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  const club = await getDefaultClub();
  if (admin.clubId !== club.id) {
    return NextResponse.json({ error: "Not logged in" }, { status: 401 });
  }
  try {
    const result = await runListenerConversion(club);
    return NextResponse.json({ ok: true, result });
  } catch (err) {
    console.error("runListenerConversion failed:", err);
    return NextResponse.json({ error: "Something went wrong partway — load the preview again to see what's left." }, { status: 500 });
  }
}
