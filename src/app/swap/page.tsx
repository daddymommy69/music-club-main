import type { Metadata } from "next";
import Link from "next/link";
import SiteHeader from "@/app/_components/SiteHeader";
import AccountAuth from "@/app/_components/AccountAuth";
import SwapRound from "@/app/_components/SwapRound";
import { getSessionMember } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { ensureNextRound, getCurrentRound, listRounds } from "@/lib/swap";
import { phaseOf, roundLabel } from "@/lib/swapRules";
import { roundProps } from "./roundProps";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Song swap" };

/**
 * Song swap (2026-12-21): the current round up top, past reveals
 * below. Anyone can see the prompt and past results; adding a song,
 * listening and voting need a club account. This page's own URL is the
 * invite link: signing up here is the same email-code account as the
 * rest of the site.
 */
export default async function SwapPage() {
  const club = await getDefaultClub();
  await ensureNextRound(club.id).catch(() => null);
  const [viewer, current, rounds] = await Promise.all([
    getSessionMember(),
    getCurrentRound(club.id),
    listRounds(club.id),
  ]);
  const past = rounds.filter((r) => r.id !== current?.id && phaseOf(r) === "results");

  return (
    <>
      <SiteHeader />
      <main className="col page gz-up">
        <h1 className="swap-title">song swap</h1>
        <p className="mut swap-intro">
          Every round has one prompt. Everyone adds one song that fits, the songs become a playlist, and everyone
          picks up to 3 favorites (not their own). Who added what stays secret until the reveal.
        </p>

        {!viewer && (
          <div className="swap-join">
            <div className="label" style={{ marginBottom: 8 }}>Sign in or join to play</div>
            <AccountAuth />
          </div>
        )}

        {current ? (
          <SwapRound {...await roundProps(current, viewer)} />
        ) : (
          <p className="empty-state">The first round hasn&rsquo;t been set up yet. Check back soon.</p>
        )}

        {past.length > 0 && (
          <>
            <div className="label" style={{ marginTop: 36, marginBottom: 10 }}>Past rounds</div>
            <div className="roster-list">
              {past.map((r) => (
                <div className="roster-row" key={r.id}>
                  <span className="roster-name">
                    <Link href={`/swap/${r.num}`}>{r.prompt}</Link>
                  </span>
                  <span className="roster-meta">{roundLabel(r)}</span>
                </div>
              ))}
            </div>
          </>
        )}
      </main>
    </>
  );
}
