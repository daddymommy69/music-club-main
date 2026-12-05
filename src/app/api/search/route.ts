import { NextResponse } from "next/server";
import { getDefaultClub } from "@/lib/club";
import { getOpenDrop } from "@/lib/room";
import { getSessionMember } from "@/lib/memberSession";
import { searchSite, searchSpotifyGroup } from "@/lib/siteSearch";
import { MIN_QUERY_LENGTH } from "@/lib/siteSearchMatch";

/**
 * Site-wide header search (2026-12-04 — claude/search-spec.md).
 *
 *   GET /api/search?q=…&scope=site     → { songs, artists, people, drops, canAdd }
 *   GET /api/search?q=…&scope=spotify  → { spotify, canAdd }   (spotify: null = unavailable)
 *   GET /api/search?q=…                → everything at once
 *
 * The header calls the two scopes in parallel so site results render
 * without waiting on Spotify. canAdd = viewer is a curator AND a drop
 * is open — same gate as Browse's curator add. Listener Picks are off,
 * so non-curators never get an Add.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim().slice(0, 100);
  const scopeParam = searchParams.get("scope");
  const scope = scopeParam === "site" || scopeParam === "spotify" ? scopeParam : "all";

  const empty = { songs: [], artists: [], people: [], drops: [], spotify: [], canAdd: false };
  if (q.length < MIN_QUERY_LENGTH) return NextResponse.json(empty);

  const club = await getDefaultClub();
  const [viewer, openDrop] = await Promise.all([getSessionMember(), getOpenDrop(club)]);
  const canAdd = !!viewer?.isCurator && viewer.clubId === club.id && !!openDrop;

  if (scope === "site") {
    const site = await searchSite(club, q, openDrop, canAdd);
    return NextResponse.json({ ...site, canAdd });
  }
  if (scope === "spotify") {
    const spotify = await searchSpotifyGroup(club, q, openDrop, canAdd);
    return NextResponse.json({ spotify, canAdd });
  }

  const [site, spotify] = await Promise.all([
    searchSite(club, q, openDrop, canAdd),
    searchSpotifyGroup(club, q, openDrop, canAdd),
  ]);
  return NextResponse.json({ ...site, spotify, canAdd });
}
