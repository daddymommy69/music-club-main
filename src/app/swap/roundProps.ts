import type { Member, SwapRound } from "@/db/schema";
import { getRoundView, isBlocked } from "@/lib/swap";
import type { SwapRoundProps } from "@/app/_components/SwapRound";

/** Server side of a song swap round card: the viewer-safe view from
 * src/lib/swap.ts, with dates turned into strings for the client. */
export async function roundProps(round: SwapRound, viewer: Member | null): Promise<SwapRoundProps> {
  const [view, blocked] = await Promise.all([getRoundView(round, viewer), viewer ? isBlocked(viewer.id) : false]);
  return {
    ...view,
    round: {
      ...view.round,
      opensAt: view.round.opensAt.toISOString(),
      votingAt: view.round.votingAt.toISOString(),
      closesAt: view.round.closesAt.toISOString(),
    },
    signedIn: !!viewer,
    blocked,
  };
}
