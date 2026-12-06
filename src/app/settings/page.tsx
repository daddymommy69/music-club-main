import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSessionMember } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { isCycleValue } from "@/lib/cycle";
import LogoutButton from "@/app/_components/LogoutButton";
import SettingsBoard from "@/app/_components/SettingsBoard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Settings" };

// #/settings (design-handoff.md §9): club rename, the cycle picker, and
// the join code. Curator-gated, same as the curator workspace embedded
// in /account — this changes what every subscriber-facing countdown
// shows. Stays its own page (2026-10 account consolidation decision —
// see claude/next-build.md) rather than folding in alongside the rest
// of the curator tools, since club-wide settings are a different kind
// of control than the day-to-day pick/ship workspace.
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ spotify?: string }>;
}) {
  const curator = await getSessionMember();
  if (!curator || !curator.isCurator) redirect("/account");

  const club = await getDefaultClub();
  // Defensive fallback only — the DB column is constrained to the same
  // enum, so this should never actually miss.
  const cycle = isCycleValue(club.cycle) ? club.cycle : "manual";
  const { spotify: spotifyStatus } = await searchParams;

  return (
    <main className="shell page">
      <div style={{ marginBottom: 18 }}>
        <Link href="/curator" className="mut" style={{ fontSize: 11 }}>
          ← Back to curator tools
        </Link>
      </div>

      <Link href="/releases" className="wordmark" style={{ display: "block", marginBottom: 4 }}>
        {club.name}
      </Link>
      <p className="mut" style={{ fontSize: 11.5, marginBottom: 16 }}>
        Settings
      </p>

      <SettingsBoard
        clubName={club.name}
        cycle={cycle}
        cycleCustomDays={club.cycleCustomDays}
        spotifyConnected={club.spotifyRefreshToken != null}
        spotifyCallbackStatus={spotifyStatus ?? null}
      />

      <div style={{ marginTop: 28 }}>
        <LogoutButton />
      </div>
    </main>
  );
}
