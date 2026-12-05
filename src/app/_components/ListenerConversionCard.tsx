"use client";

import { useState } from "react";
import type {
  ConversionPlan,
  ConversionPlanItem,
  ConversionResult,
  SpotifyOutcome,
} from "@/lib/listenerConversion";

/**
 * Admin tool (2026-12-04 — see src/lib/listenerConversion.ts): first a
 * preview of exactly which old Listener Picks will move onto their drop,
 * then one confirmed click to do it. The founder asked to see the list
 * first ("yes, show me first"), so nothing moves until "Move N picks"
 * and its confirm step are both clicked.
 */
export default function ListenerConversionCard() {
  const [plan, setPlan] = useState<ConversionPlan | null>(null);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [busy, setBusy] = useState<"preview" | "run" | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadPreview() {
    setBusy("preview");
    setError(null);
    setResult(null);
    setConfirming(false);
    try {
      const res = await fetch("/api/admin/listener-conversion");
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't load the preview. Try again.");
        return;
      }
      setPlan(data.plan);
    } catch {
      setError("Couldn't load the preview. Try again.");
    } finally {
      setBusy(null);
    }
  }

  async function run() {
    setBusy("run");
    setError(null);
    try {
      const res = await fetch("/api/admin/listener-conversion", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Try again.");
        return;
      }
      setResult(data.result);
      setPlan(null);
      setConfirming(false);
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setBusy(null);
    }
  }

  const toMove = plan?.items.filter((i) => i.status === "convert") ?? [];
  const skipped = plan?.items.filter((i) => i.status !== "convert") ?? [];

  return (
    <div className="settings-section">
      <label className="label" style={{ display: "block", marginBottom: 8 }}>
        Move old Listener Picks onto their drops
      </label>
      <p className="mut" style={{ fontSize: 11.5, lineHeight: 1.6, marginBottom: 12 }}>
        Turns every old Listener Pick into a Curator Pick credited to whoever added it, adds it to that
        drop&rsquo;s Spotify playlist if the drop already shipped (at the end, no emails), and removes the
        separate Listener Pick playlists from Spotify. Load the preview first. Nothing changes until you
        confirm.
      </p>

      {!plan && !result && (
        <button type="button" className="btn" style={{ width: "auto" }} onClick={loadPreview} disabled={busy != null}>
          {busy === "preview" ? "Loading…" : "Load preview"}
        </button>
      )}

      {plan && (
        <div>
          {!plan.spotifyConnected && (
            <p className="notice error" style={{ marginBottom: 10 }}>
              Spotify isn&rsquo;t connected for the club right now, so playlists won&rsquo;t be touched — only the
              website will change. Reconnect Spotify first if you want the playlists updated too.
            </p>
          )}

          <p style={{ fontSize: 12.5, marginBottom: 8 }}>
            {toMove.length === 0
              ? "No Listener Picks left to move."
              : `${toMove.length} pick${toMove.length === 1 ? "" : "s"} will move:`}
          </p>
          {toMove.length > 0 && <PlanList items={toMove} />}

          {skipped.length > 0 && (
            <>
              <p style={{ fontSize: 12.5, margin: "14px 0 8px" }}>
                {skipped.length} will be left alone:
              </p>
              <PlanList items={skipped} />
            </>
          )}

          <p style={{ fontSize: 12.5, margin: "14px 0 8px" }}>
            {plan.playlistsToRemove.length === 0
              ? "No Listener Pick playlists to remove from Spotify."
              : `Listener Pick playlists to remove from Spotify: ${plan.playlistsToRemove
                  .map((p) => `drop ${p.dropNum}`)
                  .join(", ")}`}
          </p>

          <div style={{ display: "flex", gap: 10, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
            {(toMove.length > 0 || plan.playlistsToRemove.length > 0) &&
              (confirming ? (
                <>
                  <span style={{ fontSize: 12 }}>Sure? This can&rsquo;t be undone with one click.</span>
                  <button
                    type="button"
                    className="btn btn-primary"
                    style={{ width: "auto" }}
                    onClick={run}
                    disabled={busy != null}
                  >
                    {busy === "run" ? "Moving…" : "Yes, move them"}
                  </button>
                  <button type="button" className="link-btn" onClick={() => setConfirming(false)} disabled={busy != null}>
                    Cancel
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary"
                  style={{ width: "auto" }}
                  onClick={() => setConfirming(true)}
                >
                  Move {toMove.length} pick{toMove.length === 1 ? "" : "s"}
                </button>
              ))}
            <button type="button" className="link-btn" onClick={loadPreview} disabled={busy != null}>
              Refresh preview
            </button>
          </div>
        </div>
      )}

      {result && (
        <div>
          <p style={{ fontSize: 12.5, marginBottom: 8, color: "var(--accent)" }}>
            ✓ Done — {result.items.filter((i) => i.converted).length} moved.
          </p>
          <div className="roster-list">
            {result.items.map((i) => (
              <div className="roster-row" key={i.songId} style={{ alignItems: "flex-start" }}>
                <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
                  <div>
                    {i.title} — {i.artist}
                  </div>
                  <div className="mut" style={{ fontSize: 10.5 }}>
                    drop {i.dropNum} · {i.converted ? `moved, credited to ${i.submitterName ?? "?"}` : i.note}
                    {i.converted && ` · Spotify: ${spotifyLabel(i.spotify)}`}
                  </div>
                </div>
              </div>
            ))}
          </div>
          {result.playlists.length > 0 && (
            <p style={{ fontSize: 12, marginTop: 12 }}>
              Listener Pick playlists:{" "}
              {result.playlists
                .map((p) => `drop ${p.dropNum} ${p.removed ? "removed" : "NOT removed (still on Spotify)"}`)
                .join(", ")}
            </p>
          )}
          <button type="button" className="link-btn" onClick={loadPreview} style={{ marginTop: 12 }}>
            Check again
          </button>
        </div>
      )}

      {error && (
        <p className="notice error" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
    </div>
  );
}

function PlanList({ items }: { items: ConversionPlanItem[] }) {
  return (
    <div className="roster-list">
      {items.map((i) => (
        <div className="roster-row" key={i.songId} style={{ alignItems: "flex-start" }}>
          <div style={{ flex: 1, minWidth: 0, fontSize: 12 }}>
            <div>
              {i.title} — {i.artist}
            </div>
            <div className="mut" style={{ fontSize: 10.5 }}>
              drop {i.dropNum} · {i.submitterName ?? "unknown"}
              {i.status === "convert"
                ? i.dropShipped
                  ? i.dropHasPlaylist
                    ? " · will be added to the Spotify playlist if it isn't there already"
                    : " · shipped without a Spotify playlist, so website only"
                  : " · drop still open, so it'll go out with the drop when it ships"
                : ` · ${i.note}`}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function spotifyLabel(s: SpotifyOutcome): string {
  switch (s) {
    case "added":
      return "added at the end";
    case "already-there":
      return "already in the playlist";
    case "not-found":
      return "couldn't find it on Spotify";
    case "failed":
      return "couldn't update the playlist";
    case "no-playlist":
      return "drop has no playlist";
    case "not-shipped":
      return "goes in when the drop ships";
    case "no-connection":
      return "Spotify not connected";
    default:
      return "skipped";
  }
}
