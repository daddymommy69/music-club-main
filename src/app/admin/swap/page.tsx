import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { getSessionMember } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { ensureNextRound, listBlocked, listPrompts, listRoundsForAdmin } from "@/lib/swap";
import { siteUrl } from "@/lib/site";
import { SONG_SWAP_PUBLIC } from "@/lib/features";
import SwapAdminPanel from "@/app/_components/SwapAdminPanel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Song swap · Admin" };

/** Admin → Song swap (2026-12-21): admin only, same gate as /admin. */
export default async function SwapAdminPage() {
  const member = await getSessionMember();
  if (!member?.isAdmin) redirect("/account");

  const club = await getDefaultClub();
  await ensureNextRound(club.id).catch(() => null);
  const [prompts, rounds, blocked] = await Promise.all([listPrompts(club.id), listRoundsForAdmin(club.id), listBlocked(club.id)]);
  const iso = (d: Date | null) => (d ? d.toISOString() : null);

  return (
    <main className="shell page">
      <div style={{ marginBottom: 18 }}>
        <Link href="/admin" className="mut" style={{ fontSize: 11 }}>
          ← Admin tools
        </Link>
      </div>
      <p className="label" style={{ marginBottom: 4 }}>Song swap</p>
      <SwapAdminPanel
        isPublic={SONG_SWAP_PUBLIC}
        inviteUrl={siteUrl("/swap")}
        blocked={blocked}
        prompts={prompts.map((x) => ({ id: x.id, text: x.text, status: x.status }))}
        rounds={rounds.map((r) => ({
          id: r.id,
          num: r.num,
          prompt: r.prompt,
          isTest: r.isTest,
          phase: r.phase,
          opensAt: r.opensAt.toISOString(),
          votingAt: r.votingAt.toISOString(),
          closesAt: r.closesAt.toISOString(),
          spotifyUrl: r.spotifyUrl,
          openNotifiedAt: iso(r.openNotifiedAt),
          votingNotifiedAt: iso(r.votingNotifiedAt),
          voters: r.voters,
          entries: r.entries,
        }))}
      />
    </main>
  );
}
