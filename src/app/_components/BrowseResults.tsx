import Link from "next/link";
import { Suspense } from "react";
import type { Club, Drop } from "@/db/schema";
import { BROWSE_RESULT_CAPS, searchSite, searchSpotifyGroup, type SearchSong, type SearchSpotifyTrack } from "@/lib/siteSearch";
import { getOrFetchArtistPhoto } from "@/lib/artists";
import { artistHref, artistHrefForSpotifyResult } from "@/lib/artistLink";
import { normalizeArtistName } from "@/lib/normalize";
import AddToDropButton from "./AddToDropButton";
import FallbackImg from "./FallbackImg";
import PlayableArt from "./PlayableArt";
import RoleName from "./RoleName";

/**
 * Browse's full search results (2026-12-05 — replaces Browse's own
 * search box; the header search's "See all results on Browse" lands
 * here as /browse?q=…). Founder's calls: up to 5 per section, every
 * section always shown (with a "no matches" line when empty), and the
 * usual Browse directory stays below (canvas option A).
 *
 * Rows behave like the old Browse search: artwork plays, a site song's
 * title opens its drop, the artist name opens the artist page on this
 * site. Spotify results link to the artist page here too, never out to
 * Spotify. Curators get Add (or "In this drop") when a drop is open.
 *
 * Site sections render straight away; Spotify streams in under its own
 * Suspense boundary so a slow Spotify call never holds the page.
 */

function Section({ title, spotifyDot, children }: { title: string; spotifyDot?: boolean; children: React.ReactNode }) {
  return (
    <section style={{ marginTop: 28 }}>
      <div className="label" style={{ marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
        {spotifyDot && <span className="hs-spotify-dot" aria-hidden="true" />}
        {title}
      </div>
      {children}
    </section>
  );
}

function NoMatch({ children }: { children: React.ReactNode }) {
  return (
    <p className="mut" style={{ fontSize: 12, margin: "4px 0 0" }}>
      {children}
    </p>
  );
}

function AddOrInDrop({ canAdd, inDrop, button }: { canAdd: boolean; inDrop: boolean; button: React.ReactNode }) {
  if (!canAdd) return null;
  if (inDrop)
    return (
      <span className="mut" style={{ fontSize: 11, flexShrink: 0 }}>
        In this drop
      </span>
    );
  return <>{button}</>;
}

function SiteSongRow({ song, canAdd }: { song: SearchSong; canAdd: boolean }) {
  return (
    <div className="roster-row" style={{ display: "flex", alignItems: "center", gap: 10 }}>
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
        <Link href={song.href} className="track-title" style={{ display: "block", width: "fit-content", maxWidth: "100%" }}>
          {song.title}
        </Link>
        <Link href={artistHref(song.artist)} className="track-artist" style={{ display: "block", width: "fit-content", maxWidth: "100%" }}>
          {song.artist}
        </Link>
        <div className="mut" style={{ fontSize: 10, marginTop: 2 }}>
          {song.likeCount > 0 && `♥ ${song.likeCount} · `}
          {song.rating.count > 0 && `★ ${song.rating.average?.toFixed(1)} · `}
          drop {String(song.dropNum).padStart(2, "0")}
        </div>
      </div>
      <AddOrInDrop canAdd={canAdd} inDrop={song.inDrop} button={<AddToDropButton songId={song.songId} />} />
    </div>
  );
}

function SpotifyRow({ track, canAdd }: { track: SearchSpotifyTrack; canAdd: boolean }) {
  return (
    <div className="roster-row" style={{ display: "flex", alignItems: "center", gap: 10 }}>
      <PlayableArt
        spotifyUri={`spotify:track:${track.id}`}
        artworkUrl={track.artworkUrl}
        title={track.title}
        artist={track.artist}
        songId={null}
        className="track-row-art"
        fallbackClassName="track-row-art track-row-art-empty"
      />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div className="track-title">{track.title}</div>
        <Link href={artistHrefForSpotifyResult(track.artist, track.artistSpotifyId)} className="track-artist" style={{ display: "block", width: "fit-content", maxWidth: "100%" }}>
          {track.artist}
        </Link>
        {track.album && (
          <div className="mut" style={{ fontSize: 10, marginTop: 2 }}>
            {track.album}
          </div>
        )}
      </div>
      <AddOrInDrop
        canAdd={canAdd}
        inDrop={track.inDrop}
        button={
          <AddToDropButton
            spotify={{
              id: track.id,
              title: track.title,
              artist: track.artist,
              artworkUrl: track.artworkUrl,
              externalUrl: track.externalUrl,
            }}
          />
        }
      />
    </div>
  );
}

/** One artist tile, same look as Browse's Artists grid (moved here from
 * browse/page.tsx so both the results and the directory use it). */
export async function ArtistTile({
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

async function SpotifyResults({
  club,
  q,
  openDrop,
  canAdd,
}: {
  club: Club;
  q: string;
  openDrop: Drop | null;
  canAdd: boolean;
}) {
  const tracks = await searchSpotifyGroup(club, q, openDrop, canAdd, BROWSE_RESULT_CAPS.spotify);
  if (tracks === null) return <NoMatch>Spotify search isn&rsquo;t available right now.</NoMatch>;
  if (tracks.length === 0) return <NoMatch>No matches on Spotify.</NoMatch>;
  return (
    <div className="roster-list">
      {tracks.map((t) => (
        <SpotifyRow key={t.id} track={t} canAdd={canAdd} />
      ))}
    </div>
  );
}

export default async function BrowseResults({
  club,
  q,
  openDrop,
  canAdd,
}: {
  club: Club;
  q: string;
  openDrop: Drop | null;
  canAdd: boolean;
}) {
  const site = await searchSite(club, q, openDrop, canAdd, BROWSE_RESULT_CAPS);
  const quoted = <>&ldquo;{q}&rdquo;</>;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 12 }}>
        <h1 style={{ fontSize: 19, letterSpacing: "-0.02em", margin: 0, minWidth: 0, overflowWrap: "anywhere" }}>
          Results for {quoted}
        </h1>
        <Link href="/browse" style={{ fontSize: 11.5, color: "var(--accent)", flexShrink: 0 }}>
          Clear search
        </Link>
      </div>

      <Section title="Songs on the site">
        {site.songs.length === 0 ? (
          <NoMatch>No songs on the site match {quoted}.</NoMatch>
        ) : (
          <div className="roster-list">
            {site.songs.map((s) => (
              <SiteSongRow key={s.songId} song={s} canAdd={canAdd} />
            ))}
          </div>
        )}
      </Section>

      <Section title="Artists">
        {site.artists.length === 0 ? (
          <NoMatch>No artists match {quoted}.</NoMatch>
        ) : (
          <div className="browse-artist-grid">
            {site.artists.map((a) => (
              <ArtistTile
                key={a.href}
                club={club}
                artist={{ normalizedName: normalizeArtistName(a.name), displayName: a.name, dropCount: a.dropCount }}
              />
            ))}
          </div>
        )}
      </Section>

      <Section title="People">
        {site.people.length === 0 ? (
          <NoMatch>No people match {quoted}.</NoMatch>
        ) : (
          <div className="roster-list">
            {site.people.map((p) => (
              <Link
                key={p.slug}
                href={p.href}
                className="roster-row"
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <span className="roster-name">
                  <RoleName name={p.name} isCurator={p.isCurator} />
                </span>
                <span className="roster-meta">
                  {p.songCount} song{p.songCount === 1 ? "" : "s"}
                </span>
              </Link>
            ))}
          </div>
        )}
      </Section>

      <Section title="Drops">
        {site.drops.length === 0 ? (
          <NoMatch>No drops match {quoted}.</NoMatch>
        ) : (
          <div className="roster-list">
            {site.drops.map((d) => (
              <Link
                key={d.num}
                href={d.href}
                className="roster-row"
                style={{ display: "flex", alignItems: "center", gap: 10 }}
              >
                <span className="hs-art hs-mini-cover" aria-hidden="true">
                  {[0, 1, 2, 3].map((i) =>
                    d.covers[i] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={d.covers[i] as string} alt="" loading="lazy" />
                    ) : (
                      <span key={i} className="hs-art-ph" />
                    )
                  )}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span className="track-title" style={{ display: "block" }}>
                    {d.label}
                  </span>
                  <span className="track-artist" style={{ display: "block" }}>
                    {d.detail}
                  </span>
                </span>
                <span className="mut" aria-hidden="true" style={{ fontSize: 12 }}>
                  →
                </span>
              </Link>
            ))}
          </div>
        )}
      </Section>

      <Section title="From Spotify" spotifyDot>
        <Suspense fallback={<NoMatch>Searching Spotify…</NoMatch>}>
          <SpotifyResults club={club} q={q} openDrop={openDrop} canAdd={canAdd} />
        </Suspense>
      </Section>
    </div>
  );
}
