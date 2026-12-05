import Link from "next/link";
import SiteHeader from "@/app/_components/SiteHeader";
import BrowseSearch from "@/app/_components/BrowseSearch";
import FallbackImg from "@/app/_components/FallbackImg";
import PlayableArt from "@/app/_components/PlayableArt";
import { PlayQueue } from "@/app/_components/NowPlayingProvider";
import { getDefaultClub } from "@/lib/club";
import { getOpenDrop } from "@/lib/room";
import { getSessionMember } from "@/lib/memberSession";
import { getBrowseDirectory } from "@/lib/browse";
import { getOrFetchArtistPhoto } from "@/lib/artists";
import { artistHref } from "@/lib/artistLink";
import { userHref } from "@/lib/userHref";
import RoleName from "@/app/_components/RoleName";
import type { Club } from "@/db/schema";

export const dynamic = "force-dynamic";

/**
 * /browse (2026-10-07 — replaces /submit, see claude/next-build.md).
 * Default view is a plain directory of every artist and song that's
 * actually been featured on the site, open to logged-out visitors, no
 * typing required. The one search bar (BrowseSearch) is a separate
 * thing layered on top — live Spotify search, with a "submit as my
 * pick" action that only shows up when a drop is currently open.
 */
export default async function BrowsePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // ?q= pre-fills the search box (2026-12-04 — the header search's
  // "See all results on Browse" link).
  const rawQ = (await searchParams).q;
  const initialQuery = (Array.isArray(rawQ) ? rawQ[0] : rawQ)?.trim().slice(0, 100) ?? "";
  const club = await getDefaultClub();
  const [openDrop, viewer, directory] = await Promise.all([
    getOpenDrop(club),
    getSessionMember(),
    getBrowseDirectory(club.id),
  ]);

  return (
    <>
      <SiteHeader />
      <main className="col page gz-up">
        <h1 style={{ fontSize: 19, letterSpacing: "-0.02em", marginBottom: 8 }}>
          Browse music
        </h1>
        <p className="mut" style={{ fontSize: 12.5, lineHeight: 1.6, marginBottom: 20 }}>
          Every artist and song that&rsquo;s been featured here — search below to find a song on
          Spotify{openDrop && viewer?.isCurator ? " and add it to this cycle\u2019s drop." : "."}
        </p>

        <BrowseSearch
          key={initialQuery}
          isLoggedIn={!!viewer}
          isCurator={!!viewer?.isCurator}
          dropOpen={!!openDrop}
          initialQuery={initialQuery}
        />

        <div className="label" style={{ margin: "32px 0 12px" }}>
          Artists
        </div>
        {directory.artists.length === 0 ? (
          <p className="mut" style={{ fontSize: 12.5, marginBottom: 20 }}>
            No artists yet — they&rsquo;ll show up here once a drop ships.
          </p>
        ) : (
          <div className="browse-artist-grid" style={{ marginBottom: 32 }}>
            {directory.artists.map((artist) => (
              <ArtistTile key={artist.normalizedName} club={club} artist={artist} />
            ))}
          </div>
        )}

        <div className="label" style={{ margin: "12px 0 12px" }}>
          Songs
        </div>
        {directory.songs.length === 0 ? (
          <p className="mut" style={{ fontSize: 12.5 }}>
            No songs yet — they&rsquo;ll show up here once a drop ships.
          </p>
        ) : (
          <div className="browse-song-grid">
            {/* Artwork = play target, title/artist = link to the artist
                page — same split as every drop-page tracklist row
                (2026-10-08 — founder's own ask: "the song links under
                songs to act like the ones in the drops" — see
                claude/next-build.md). Smaller tiles than the Artists
                grid above, .browse-song-grid, per the same request.
                Player revamp (2026-10-08 — see claude/next-build.md):
                this whole grid is its own queue — clicking any song
                plays through every song on the site, in this order,
                with shuffle/back/next/loop all operating on this same
                site-wide list. */}
            <PlayQueue songs={directory.songs}>
              {directory.songs.map((song) => (
                <div key={song.songId} className="drop-card-wrap">
                  <div className="song-tile">
                    <PlayableArt
                      spotifyUri={song.spotifyUri}
                      artworkUrl={song.artworkUrl}
                      title={song.title}
                      artist={song.artist}
                      songId={song.songId}
                      className=""
                      fallbackClassName="song-tile-empty"
                    />
                  </div>
                  <Link href={artistHref(song.artist)} className="drop-card">
                    <div className="info">
                      <div className="title">{song.title}</div>
                      <div className="meta">{song.artist}</div>
                    </div>
                  </Link>
                </div>
              ))}
            </PlayQueue>
          </div>
        )}

        {/* Users (2026-10-19 — founder's own ask: "a users tab in
            browse so it can include anyone who is apart fo the
            website"). Text-only tiles, no photo — unlike artists,
            there's no Spotify lookup to pull one from. Everyone with a
            slug shows up here, not just curators or contributors
            (founder: "i think everyone does" get a profile page). */}
        <div className="label" style={{ margin: "32px 0 12px" }}>
          Users
        </div>
        {directory.users.length === 0 ? (
          <p className="mut" style={{ fontSize: 12.5 }}>
            No users yet.
          </p>
        ) : (
          <div className="roster-list">
            {directory.users.map((user) => (
              <Link
                key={user.slug}
                href={userHref(user.slug)}
                className="roster-row"
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <span className="roster-name">
                  <RoleName name={user.name} isCurator={user.isCurator} />
                </span>
                <span className="roster-meta">
                  {user.songCount} song{user.songCount === 1 ? "" : "s"}
                </span>
              </Link>
            ))}
          </div>
        )}
      </main>
    </>
  );
}

async function ArtistTile({
  club,
  artist,
}: {
  club: Club;
  artist: { normalizedName: string; displayName: string; dropCount: number };
}) {
  const photoUrl = await getOrFetchArtistPhoto(club, artist.normalizedName, artist.displayName);

  return (
    <div className="drop-card-wrap">
      <Link href={artistHref(artist.displayName)} className="drop-card">
        <div className="song-tile">
          {photoUrl ? (
            <FallbackImg src={photoUrl} className="" fallbackClassName="song-tile-empty" />
          ) : (
            <div className="song-tile-empty" aria-hidden="true" />
          )}
        </div>
        <div className="info">
          <div className="title">{artist.displayName}</div>
          <div className="meta">
            {artist.dropCount} drop{artist.dropCount === 1 ? "" : "s"}
          </div>
        </div>
      </Link>
    </div>
  );
}
