import { NextResponse } from "next/server";
import { getDefaultClub } from "@/lib/club";
import { getSessionMember } from "@/lib/memberSession";
import { getSpotifyAccessToken, searchSpotifyTracks } from "@/lib/spotify";

/** Song swap's song search: Spotify results through the club's
 * connected account. Signed-in members only, so the club's Spotify
 * quota isn't open to the whole internet. */
export async function GET(request: Request) {
  const member = await getSessionMember();
  if (!member) return NextResponse.json({ error: "Sign in to search." }, { status: 401 });
  const q = (new URL(request.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return NextResponse.json({ results: [] });
  const token = await getSpotifyAccessToken(await getDefaultClub());
  if (!token) return NextResponse.json({ results: [], unavailable: true });
  const results = await searchSpotifyTracks(token, q, 8);
  return NextResponse.json({
    results: results.map((r) => ({ id: r.id, title: r.title, artist: r.artist, album: r.album, artworkUrl: r.artworkUrl })),
  });
}
