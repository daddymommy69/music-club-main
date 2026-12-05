"use client";

import { useState } from "react";

/**
 * Curator-only "Add" for a song that's already on the site (2026-12-04 —
 * see claude/next-build.md). Shown on Browse's "This site" tab, artist
 * pages and user profiles, only when the viewer is a curator and a drop
 * is open. It adds the song to the open drop as a Curator Pick through
 * /api/room/picks/from-song.
 *
 * It uses the same "warn, don't block" duplicate prompt as every other
 * curator add.
 */
export type SpotifyAddTarget = {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string | null;
  externalUrl: string | null;
};

/**
 * Takes either an existing site song (`songId` → /api/room/picks/from-song)
 * or a Spotify search result (`spotify` → /api/room/picks/spotify, the
 * same endpoint Browse's SpotifyResultRow uses for curators). The header
 * search (2026-12-04, HeaderSearch.tsx) uses both.
 */
export default function AddToDropButton(props: { songId: number } | { spotify: SpotifyAddTarget }) {
  const [state, setState] = useState<"idle" | "adding" | "added" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [duplicate, setDuplicate] = useState<{ title: string | null; artist: string | null } | null>(null);

  async function add(force: boolean) {
    setState("adding");
    setError(null);
    try {
      const res =
        "spotify" in props
          ? await fetch("/api/room/picks/spotify", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                spotifyId: props.spotify.id,
                title: props.spotify.title,
                artist: props.spotify.artist,
                artworkUrl: props.spotify.artworkUrl,
                externalUrl: props.spotify.externalUrl,
                force,
              }),
            })
          : await fetch("/api/room/picks/from-song", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ songId: props.songId, force }),
            });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't add that. Try again.");
        setState("error");
        return;
      }
      if (data.duplicate) {
        setDuplicate(data.existing ?? {});
        setState("idle");
        return;
      }
      setDuplicate(null);
      setState("added");
    } catch {
      setError("Couldn't add that. Try again.");
      setState("error");
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, flexShrink: 0 }}>
      {(state === "idle" || state === "error") && !duplicate && (
        <button
          type="button"
          className="btn"
          style={{ width: "auto", minHeight: 32, height: 32, padding: "0 12px", fontSize: 11 }}
          onClick={() => add(false)}
        >
          Add
        </button>
      )}
      {state === "adding" && (
        <span className="mut" style={{ fontSize: 11 }}>
          Adding…
        </span>
      )}
      {state === "added" && <span style={{ fontSize: 11, color: "var(--accent)" }}>✓ Added</span>}
      {duplicate && (
        <div className="duplicate-notice gz-up" style={{ maxWidth: 260 }}>
          <p style={{ fontSize: 12, lineHeight: 1.6 }}>
            {duplicate.title && duplicate.artist
              ? `"${duplicate.title}" by ${duplicate.artist} is already in for this drop.`
              : "This is already in for this drop."}{" "}
            Still want to add it?
          </p>
          <div style={{ display: "flex", gap: 10, marginTop: 8 }}>
            <button
              type="button"
              className="btn"
              style={{ width: "auto", minHeight: 32, height: 32, padding: "0 12px", fontSize: 11.5 }}
              onClick={() => add(true)}
            >
              Add it anyway
            </button>
            <button type="button" className="link-btn" onClick={() => setDuplicate(null)}>
              Never mind
            </button>
          </div>
        </div>
      )}
      {state === "error" && error && (
        <p className="notice error" style={{ marginTop: 0, fontSize: 11 }}>
          {error}
        </p>
      )}
    </div>
  );
}
