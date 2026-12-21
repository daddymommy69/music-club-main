import type { Metadata } from "next";
import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import SiteHeader from "@/app/_components/SiteHeader";
import RoleName from "@/app/_components/RoleName";
import PlayableArt from "@/app/_components/PlayableArt";
import AddToDropButton from "@/app/_components/AddToDropButton";
import { PlayQueue } from "@/app/_components/NowPlayingProvider";
import { artistHref } from "@/lib/artistLink";
import { getUserProfileData } from "@/lib/userProfile";
import { getSessionMember } from "@/lib/memberSession";
import { getDefaultClub } from "@/lib/club";
import { getOpenDrop } from "@/lib/room";
import { LISTENER_PICKS_ENABLED } from "@/lib/features";
import { getMemberBySlug } from "@/lib/members";
import { getSwapProfile } from "@/lib/swap";

export const dynamic = "force-dynamic";

/** One profile load per request, shared by the tab title and the page. */
const loadProfile = cache((slug: string) => getUserProfileData(slug));

/** Tab title: the person's name (2026-12-06 QA sweep). */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const profile = await loadProfile(decodeURIComponent(slug));
  return profile ? { title: profile.name } : {};
}

/**
 * A member's public profile page (/u/[slug], 2026-10-19 — founder's own
 * ask, started as "make contributing curators clickable" and grown into
 * "everyone gets a profile" — see claude/next-build.md). Styled like
 * src/app/artist/[name]/page.tsx on purpose (founder: "i like it liek
 * the artsts pages"). Public to any visitor, no login required — same
 * spirit as artist pages. 404s only when no member has this exact
 * slug; unlike artist pages there's a real row behind this one, so an
 * inactive/former-curator's page keeps working exactly the same way as
 * anyone else's (founder: "yes keep it how it is").
 */
export default async function UserProfilePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await loadProfile(decodeURIComponent(slug));
  if (!profile) notFound();

  // Curator-only "Add" per song (2026-12-04), shown only while a drop is open.
  const viewer = await getSessionMember();
  // Song swap stats (2026-12-21, Jacob's pick: no points leaderboard,
  // just each player's own record here).
  const swapMember = await getMemberBySlug(decodeURIComponent(slug));
  const swap = swapMember ? await getSwapProfile(swapMember.id).catch(() => null) : null;
  const canAddToDrop = !!viewer?.isCurator && !!(await getOpenDrop(await getDefaultClub()));

  return (
    <>
      <SiteHeader />
      <main className="col page gz-up">
        {/* 2026-10-26 round — see claude/next-build.md: founder's own ask,
            same back link the artist pages got in round 29, for the same
            reason — this page is styled to match them on purpose. */}
        <div style={{ marginBottom: 18 }}>
          <Link href="/browse" className="mut" style={{ fontSize: 11 }}>
            ← Back to Browse
          </Link>
        </div>

        <h1 style={{ fontSize: 19, letterSpacing: "-0.02em", marginBottom: 6 }}>
          <RoleName name={profile.name} isCurator={profile.isCurator} />
        </h1>
        {profile.bio?.trim() && (
          <p className="mut" style={{ fontSize: 12.5, lineHeight: 1.6, marginBottom: 12, maxWidth: 480 }}>
            {profile.bio.trim()}
          </p>
        )}
        <p className="mut" style={{ fontSize: 12, marginBottom: 24 }}>
          {profile.dropCount} drop{profile.dropCount === 1 ? "" : "s"} touched · {profile.songCount} song
          {profile.songCount === 1 ? "" : "s"} added
        </p>

        {profile.songs.length > 0 && (
          <>
            <div className="label" style={{ marginBottom: 12 }}>
              Songs
            </div>
            {/* Player revamp pattern, same as artist pages: this user's
                songs are their own queue. */}
            <PlayQueue
              songs={profile.songs.map((s) => ({
                songId: s.songId,
                spotifyUri: s.spotifyUri,
                artworkUrl: s.artworkUrl,
                title: s.title,
                artist: s.artist,
              }))}
            >
              <div className="roster-list" style={{ marginBottom: 32 }}>
                {profile.songs.map((song) => (
                  <div className="roster-row" key={song.songId} style={{ flexDirection: "column", alignItems: "stretch", gap: 4 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <PlayableArt
                        spotifyUri={song.spotifyUri}
                        artworkUrl={song.artworkUrl}
                        title={song.title}
                        artist={song.artist}
                        songId={song.songId}
                        className="track-row-art"
                        fallbackClassName="track-row-art track-row-art-empty"
                      />
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                          <span className="roster-name">
                            <Link href={`/drop/${song.dropNum}`}>{song.title}</Link>
                          </span>
                          {/* flexShrink:0 + nowrap (2026-10-26 round — see
                              claude/next-build.md: founder's report that this
                              stats line broke onto two lines whenever the
                              title next to it was long enough to wrap) — this
                              span is a flex item with no width of its own set,
                              so without these a long title made the row's own
                              flexbox shrink BOTH items to fit, wrapping this
                              one's text internally too. The title is free to
                              wrap to as many lines as it needs; this just
                              never joins it. */}
                          <span className="roster-meta" style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                            drop {song.dropNum} · ♥ {song.likeCount}
                            {song.rating.count > 0 && ` · ★ ${song.rating.average?.toFixed(1)}`}
                          </span>
                        </div>
                        <div className="mut" style={{ fontSize: 10.5 }}>
                          <Link href={artistHref(song.artist)}>{song.artist}</Link>
                          {LISTENER_PICKS_ENABLED && song.pickType === "listener" && " · listener pick"}
                        </div>
                      </div>
                      {canAddToDrop && <AddToDropButton songId={song.songId} />}
                    </div>
                  </div>
                ))}
              </div>
            </PlayQueue>
          </>
        )}

        {swap && swap.roundsPlayed > 0 && (
          <>
            <div className="label" style={{ marginBottom: 6 }}>
              Song swap
            </div>
            <p className="mut" style={{ fontSize: 12, marginBottom: 12 }}>
              {swap.roundsPlayed} round{swap.roundsPlayed === 1 ? "" : "s"} played · {swap.wins} win
              {swap.wins === 1 ? "" : "s"}
            </p>
            <PlayQueue
              songs={swap.songs.map((s) => ({
                songId: null,
                spotifyUri: s.spotifyUri,
                artworkUrl: s.artworkUrl,
                title: s.title,
                artist: s.artist,
              }))}
            >
              <div className="roster-list" style={{ marginBottom: 32 }}>
                {swap.songs.map((s) => (
                  <div className="roster-row" key={s.roundNum} style={{ alignItems: "center", gap: 10 }}>
                    <PlayableArt
                      spotifyUri={s.spotifyUri}
                      artworkUrl={s.artworkUrl}
                      title={s.title}
                      artist={s.artist}
                      songId={null}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <span className="roster-name">{s.title}</span>
                      <div className="mut" style={{ fontSize: 10.5 }}>
                        {s.artist} · <Link href={`/swap/${s.roundNum}`}>{s.prompt}</Link>
                      </div>
                    </div>
                    <span className="roster-meta" style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
                      {s.rank === 1 ? "won" : `#${s.rank}`} of {s.of} · {s.points} pt{s.points === 1 ? "" : "s"}
                    </span>
                  </div>
                ))}
              </div>
            </PlayQueue>
          </>
        )}

        {profile.blurbs.length > 0 && (
          <>
            <div className="label" style={{ marginBottom: 12 }}>
              Notes
            </div>
            <div className="notes-feed">
              {profile.blurbs.map((blurb, i) => (
                <p key={i} className="mut" style={{ fontSize: 12.5, lineHeight: 1.6, marginBottom: 14 }}>
                  {/* Color-coded by note type (2026-11-04 — founder's
                      own ask): a song-level note (blurb.songTitle set)
                      colors that song's title gold, same as a curator's
                      name elsewhere; a whole-drop note (songTitle null)
                      colors its "Drop N" link instead, in the site's
                      green accent — so which kind of note this is
                      reads at a glance, reusing the same two tokens
                      /account and Admin Tools already use for role
                      colors rather than inventing new ones. */}
                  <Link
                    href={`/drop/${blurb.dropNum}`}
                    className={blurb.songTitle ? undefined : "role-member"}
                    style={{ fontWeight: 600 }}
                  >
                    Drop {blurb.dropNum}
                  </Link>
                  {blurb.songTitle && (
                    <>
                      {" · "}
                      <span className="role-curator">{blurb.songTitle}</span>
                    </>
                  )}
                  <br />
                  {blurb.text}
                </p>
              ))}
            </div>
          </>
        )}

        {profile.songs.length === 0 && profile.blurbs.length === 0 && !swap?.roundsPlayed && (
          <p className="empty-state">Nothing here yet.</p>
        )}
      </main>
    </>
  );
}
