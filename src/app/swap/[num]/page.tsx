import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import SiteHeader from "@/app/_components/SiteHeader";
import SwapRound from "@/app/_components/SwapRound";
import { getSessionMember } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { getRoundByNum } from "@/lib/swap";
import { SONG_SWAP_PUBLIC } from "@/lib/features";
import { roundProps } from "../roundProps";

export const dynamic = "force-dynamic";

async function load(numParam: string) {
  const num = Number(numParam);
  if (!Number.isInteger(num)) return null;
  const round = await getRoundByNum((await getDefaultClub()).id, num);
  // Test rounds stop being reachable once song swap launches.
  if (!round || (round.isTest && SONG_SWAP_PUBLIC)) return null;
  return round;
}

export async function generateMetadata({ params }: { params: Promise<{ num: string }> }): Promise<Metadata> {
  const round = await load((await params).num);
  return round ? { title: `Song swap ${round.isTest ? "test" : round.num}` } : {};
}

/** One song swap round on its own: the archive links here. */
export default async function SwapRoundPage({ params }: { params: Promise<{ num: string }> }) {
  const round = await load((await params).num);
  if (!round) notFound();
  const viewer = await getSessionMember();
  return (
    <>
      <SiteHeader />
      <main className="col page gz-up">
        <div style={{ marginBottom: 18 }}>
          <Link href="/swap" className="mut" style={{ fontSize: 11 }}>
            ← Song swap
          </Link>
        </div>
        <SwapRound {...await roundProps(round, viewer)} />
      </main>
    </>
  );
}
