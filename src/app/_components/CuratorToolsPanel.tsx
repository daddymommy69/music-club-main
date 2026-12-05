"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { formatRelativeTime } from "@/lib/relativeTime";
import { siteCopy, splitParagraphs } from "@/lib/copy";
import { combineDropNotes, spotifyBlurbBudget } from "@/lib/spotifyDescription";
import PlayableArt from "./PlayableArt";
import { PlayQueue } from "./NowPlayingProvider";
import ShipDropCard from "./ShipDropCard";
import Top10Card, { type Top10CardProps } from "./Top10Card";
import RoleName from "./RoleName";
import { ExternalArrowIcon } from "./icons/ArrowIcons";
import { BubbleIcon, PencilIcon, TrashIcon } from "./icons/CuratorIcons";
import { openHeaderSearch } from "@/lib/searchEvents";
import DownloadIcon from "./icons/DownloadIcon";
import { dropCoverPath } from "@/lib/dropCoverPath";

/**
 * The curator workspace (formerly the standalone /room + /overview
 * pages). 2026-12-05: now Drop / More / Settings with the drop on one
 * scroll and no Spotify search box of its own (songs are added from the
 * header search) — see CuratorToolsPanel below. The history that
 * follows describes earlier layouts. Rendered as its own "Curator tools" tab on /account
 * (2026-10-08, this round — see claude/next-build.md), shown only to
 * approved curators. Every control here posts to the same API routes
 * it always has.
 *
 * Redesigned 2026-10-08 (see claude/next-build.md, "curator tools
 * redesign") after the founder found the previous version visually
 * messy and genuinely confusing to even start using. Structural
 * changes from before:
 *   1. Adding a pick is now a live Spotify search-and-select (same
 *      pattern Browse's search bar already uses), not a paste-a-link
 *      box — with artwork, and no dependence on the long-dead Odesli
 *      lookup. Falls back to the old paste-a-link form automatically
 *      if this club's Spotify connection isn't available.
 *   2. The Columns/Stream view toggle, the per-curator note box, and
 *      the curator comment thread are all gone — unused by this team,
 *      per the founder's own answer during the redesign's requirements
 *      round. "This cycle's picks" is now one flat, removable list.
 *   3. One button-weight rule everywhere: a solid .btn-primary is
 *      reserved for exactly one true call-to-action per card (Add,
 *      Start drop, Ship drop); everything repeatable or secondary
 *      (Quick-add, Remove) is outlined or plain text. Boxes follow the
 *      same idea — .ct-card is a plain neutral card, .ct-card-emphasis
 *      (teal border) is reserved for Start/Ship, and the pile/picks/
 *      curators list no longer nest a second teal box inside another.
 *   4. No longer its own collapsible section with a "Curator tools"
 *      header of its own — now that it lives on a dedicated tab, that
 *      header/collapse was a redundant second toggle on top of the tab
 *      switch itself. Add/picks/pile/Start/Ship always render as soon
 *      as the tab is open; only Curators and Top 10 (checked less
 *      often) stay as their own small disclosures.
 */

type Pick = {
  id: number;
  title: string;
  artist: string;
  artworkUrl: string | null;
  sourceUrl: string | null;
  spotifyUri: string | null;
  curatorCredit: string;
};

type PileItem = {
  id: number;
  title: string | null;
  artist: string | null;
  artworkUrl: string | null;
  link: string;
  submittedBy: string | null;
  submittedAt: string;
  pulledAt: string | null;
};

type RosterCurator = {
  id: number;
  name: string;
  picksThisCycle: number;
  picksLifetime: number;
  joinedAt: string;
};

/** Everything the Manage-this-drop panel needs, including the short
 * "who did what" history line(s) (2026-10-08 "drop control" round —
 * see claude/next-build.md: the founder's own "lightweight... but not
 * necessary" call, so this stays one or two short lines, not a real
 * audit log). Dates arrive as ISO strings — serialized server-side in
 * src/app/account/page.tsx, same convention as every other date this
 * panel already receives (pile/roster/etc). */
type ShipCandidate = {
  dropId: number;
  dropNum: number;
  title: string | null;
  pickCount: number;
  startedBy: string | null;
  startedAt: string;
  titleUpdatedBy: string | null;
  titleUpdatedAt: string | null;
  scheduledShipAt: string | null;
};

/** A drop a curator canceled that's still eligible to be un-canceled
 * (src/lib/overview.ts's own CanceledDrop — see that type's comment
 * for the exact eligibility rule). */
type CanceledDrop = {
  num: number;
  title: string | null;
  canceledBy: string | null;
  canceledAt: string;
};

/** A shipped drop with no Spotify playlist yet — see
 * src/lib/archive.ts's getDropsMissingPlaylist for how this list is
 * built. */
type MissingPlaylistDrop = {
  num: number;
  title: string | null;
};

/** Every shipped drop, for "Drop options" below (2026-10-18 — founder's
 * own ask: "a place in curator where i can automatically download the
 * covers created from the drops"). Same shape as MissingPlaylistDrop
 * (num + title) but a different list — this is every published drop,
 * not just the ones missing a Spotify playlist. `appleUrl` (added
 * 2026-10-27) drives the always-editable Apple Music link field this
 * section grew — see DropOptionsRow below. */
type PublishedDropSummary = {
  num: number;
  title: string | null;
  appleUrl: string | null;
};

/** One post in a curator's blurb feed — about the drop, or about a
 * single song, depending on which list it's in (2026-10-16 "feed of
 * posts" redesign — see BlurbFeed below). A curator can have more than
 * one of these per drop/song now; `mine` is computed server-side
 * (src/app/account/page.tsx) from the viewer's own member id so the
 * feed can show Edit/Delete only on the viewer's own posts, without
 * the client needing to know its own id for anything else. `createdAt`
 * is the post's fixed moment; `updatedAt` moves on edit — the feed
 * shows "edited" whenever the two meaningfully differ. */
type Note = {
  id: number;
  curatorId: number;
  curatorName: string;
  text: string;
  createdAt: string;
  updatedAt: string;
  mine: boolean;
};

export type CuratorToolsPanelProps = {
  dropNum: number;
  isManual: boolean;
  daysUntilNext: number | null;
  hasOpenDrop: boolean;
  subscriberCount: number;
  picks: Pick[];
  pile: PileItem[];
  roster: RosterCurator[];
  shipCandidate: ShipCandidate | null;
  /** Curator-scheduled auto-open date for the next drop — only ever
   * meaningful (and only ever shown) while nothing's open right now. */
  nextDropOpensAt: string | null;
  canceledDrop: CanceledDrop | null;
  top10: Top10CardProps | null;
  dropsMissingPlaylist: MissingPlaylistDrop[];
  /** The open drop's own "about this drop" blurbs, one per curator who's
   * written one (2026-10-16). Empty whenever there's no open drop. */
  dropNotes: Note[];
  /** Per-song blurbs for the open drop, keyed by song id (2026-10-16).
   * A song with no blurbs yet just has no entry here. */
  songNotes: Record<number, Note[]>;
  /** Every shipped drop, oldest or newest first doesn't matter here —
   * DropCoversDisclosure sorts its own way. Powers the cover-download
   * list (2026-10-18). */
  publishedDrops: PublishedDropSummary[];
};


/**
 * 2026-10-13 bug fix (see claude/next-build.md "site clarity" round —
 * the founder's own report: "the date isnt being linked with the set
 * date for the drop"). Previously checked `isManual` FIRST and
 * returned "no scheduled date" unconditionally whenever the club's
 * overall cycle setting is manual — even when `daysUntilNext` held a
 * real value, because a curator had set this specific drop's ship
 * date in Manage Drop (ScheduleShipField -> scheduledShipAt).
 * getDropStatus() (src/lib/dropStatus.ts) already computes
 * daysUntilNext from scheduledShipAt regardless of isManual, so the
 * bug was purely here: isManual only means "no automatic cycle
 * countdown," not "no date was manually set." Now `daysUntilNext`
 * wins whenever it's present, whichever way it got set; `isManual`
 * only picks which fallback message to show when there's truly
 * nothing to count down to.
 */
function timeLabel(isManual: boolean, daysUntilNext: number | null) {
  if (daysUntilNext !== null) {
    if (daysUntilNext === 0) return "shipping today";
    return `${daysUntilNext} day${daysUntilNext === 1 ? "" : "s"}`;
  }
  return isManual ? "no scheduled date" : "timing unknown";
}

function joinedLabel(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

type CtTab = "drop" | "more";

/**
 * Two tabs plus Settings (2026-12-05 "one scroll" redesign — founder's
 * own ask: "less clicking," "reduce clutter," "the meat of my product
 * to be more visible"). Everything used every drop lives on one scroll
 * under Drop, top to bottom: a closable 3-step tip strip, the drop card
 * (status line + rename + ship date + Ship/Cancel), the songs (each
 * pick's thoughts open under it from a bubble), submissions, and the
 * drop write-up. The rarely used stuff (Curators, Top 10, Drop options,
 * missing playlists) stays on More, per his "some stuff is fine with a
 * tab." Replaces the 2026-10-23 four-tab layout (Overview / Pick songs
 * / Thoughts / More). Songs are added from the header search now; this
 * page no longer has its own Spotify search box.
 */
export default function CuratorToolsPanel({
  dropNum,
  isManual,
  daysUntilNext,
  hasOpenDrop,
  subscriberCount,
  picks,
  pile,
  roster,
  shipCandidate,
  nextDropOpensAt,
  canceledDrop,
  top10,
  dropsMissingPlaylist,
  dropNotes,
  songNotes,
  publishedDrops,
}: CuratorToolsPanelProps) {
  const router = useRouter();
  const [tab, setTab] = useState<CtTab>("drop");

  function refresh() {
    router.refresh();
  }

  const time = timeLabel(isManual, daysUntilNext);
  const statusLine = [
    daysUntilNext !== null && daysUntilNext > 0 ? `${time} left` : time,
    `${picks.length} pick${picks.length === 1 ? "" : "s"}`,
    `${pile.length} submission${pile.length === 1 ? "" : "s"}`,
    `${subscriberCount} subscriber${subscriberCount === 1 ? "" : "s"}`,
  ].join(" · ");

  return (
    <div className="gz-up">
      <div className="acc-tabs">
        <button type="button" className={`acc-tab${tab === "drop" ? " active" : ""}`} onClick={() => setTab("drop")}>
          Drop
        </button>
        <button type="button" className={`acc-tab${tab === "more" ? " active" : ""}`} onClick={() => setTab("more")}>
          More
        </button>
        {/* Only way to reach /settings anywhere in the app — same .acc-tab
            look as the real tabs even though it navigates (2026-10-27). */}
        <Link href="/settings" className="acc-tab">
          Settings
        </Link>
      </div>

      {tab === "drop" && (
        <>
          <HelpStrip />

          {!hasOpenDrop && canceledDrop && <CanceledDropBanner canceledDrop={canceledDrop} onChanged={refresh} />}
          {!hasOpenDrop && (
            <StartDropCard dropNum={dropNum} nextDropOpensAt={nextDropOpensAt} onChanged={refresh} />
          )}
          {shipCandidate && <ManageDropCard shipCandidate={shipCandidate} statusLine={statusLine} onChanged={refresh} />}

          <SongsSection hasOpenDrop={hasOpenDrop} picks={picks} songNotes={songNotes} onChanged={refresh} />
          <SubmissionsSection pile={pile} hasOpenDrop={hasOpenDrop} onAdded={refresh} />
          {hasOpenDrop && <DropBlurbCard dropNum={dropNum} dropNotes={dropNotes} onChanged={refresh} />}
          <ShowTipsButton />
        </>
      )}

      {tab === "more" && (
        <>
          {dropsMissingPlaylist.length > 0 && (
            <MissingPlaylistCard drops={dropsMissingPlaylist} onBuilt={refresh} />
          )}
          <MoreSection roster={roster} top10={top10} publishedDrops={publishedDrops} onChanged={refresh} />
        </>
      )}
    </div>
  );
}

/** True once mounted in the browser, false during the server render —
 * for anything that reads localStorage or formats a local date, so the
 * server and first client render agree. */
const noopSubscribe = () => () => {};
function useIsClient() {
  return useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false
  );
}

const TIPS_KEY = "mc-curator-tips-closed";
const TIPS_EVENT = "mc-curator-tips";

function subscribeTips(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(TIPS_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(TIPS_EVENT, cb);
  };
}

function readTipsClosed() {
  try {
    return localStorage.getItem(TIPS_KEY) === "1";
  } catch {
    return false;
  }
}

function setTipsClosed(closed: boolean) {
  try {
    if (closed) localStorage.setItem(TIPS_KEY, "1");
    else localStorage.removeItem(TIPS_KEY);
  } catch {
    // Private mode etc. — the strip just stays as it is.
  }
  window.dispatchEvent(new Event(TIPS_EVENT));
}

/**
 * "How a drop works" (2026-12-05 — founder's pick for brand-new
 * curators: a short 3-step strip at the top that can be closed). Closing
 * is remembered on this device; a small "Show tips" button at the bottom
 * brings it back. "More help" opens the same help text the old bottom
 * "help" button showed (siteCopy.curatorHelpText — Spotify auto-build,
 * scheduling, emails).
 */
function HelpStrip() {
  const isClient = useIsClient();
  const closed = useSyncExternalStore(subscribeTips, readTipsClosed, () => true);
  const [helpOpen, setHelpOpen] = useState(false);

  if (!isClient) return null;

  return (
    <>
      {closed ? null : (
        <div className="ct-tips gz-up">
          <div className="ct-tips-head">
            <span className="label">How a drop works</span>
            <button type="button" className="ct-tips-close" aria-label="Close tips" onClick={() => setTipsClosed(true)}>
              ×
            </button>
          </div>
          <ol className="ct-tips-steps">
            <li>
              <span>1</span>Search up top and tap Add
            </li>
            <li>
              <span>2</span>Tap the bubble on a song to leave a thought
            </li>
            <li>
              <span>3</span>Ship it when it&rsquo;s ready
            </li>
          </ol>
          <button type="button" className="link-btn" style={{ marginTop: 10 }} onClick={() => setHelpOpen(true)}>
            More help
          </button>
        </div>
      )}
      {helpOpen && <HelpModal onClose={() => setHelpOpen(false)} />}
    </>
  );
}

/** Brings the tip strip back once it's been closed — sits at the very
 * bottom of the Drop tab, out of the way. */
function ShowTipsButton() {
  const isClient = useIsClient();
  const closed = useSyncExternalStore(subscribeTips, readTipsClosed, () => false);
  if (!isClient || !closed) return null;
  return (
    <div style={{ marginTop: 28, textAlign: "center" }}>
      <button type="button" className="link-btn" onClick={() => setTipsClosed(false)}>
        Show tips
      </button>
    </div>
  );
}

function HelpModal({ onClose }: { onClose: () => void }) {
  const paragraphs = splitParagraphs(siteCopy.curatorHelpText);
  return (
    <div
      className="ct-help-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ct-help-modal gz-up" role="dialog" aria-modal="true" aria-label="Curator help">
        <p className="mut" style={{ fontSize: 12, lineHeight: 1.6 }}>
          {paragraphs.map((para, i) => (
            <span key={i}>
              {para}
              {i < paragraphs.length - 1 && (
                <>
                  <br />
                  <br />
                </>
              )}
            </span>
          ))}
        </p>
        <button type="button" className="ct-help-modal-close" onClick={onClose}>
          Got it
        </button>
      </div>
    </div>
  );
}

function StartDropCard({
  dropNum,
  nextDropOpensAt,
  onChanged,
}: {
  dropNum: number;
  nextDropOpensAt: string | null;
  onChanged: () => void;
}) {
  const [title, setTitle] = useState("");
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/start-drop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: title.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Try again.");
        return;
      }
      onChanged();
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setStarting(false);
    }
  }

  return (
    <div className="ct-card-emphasis gz-up" style={{ marginTop: 20 }}>
      <p className="label" style={{ marginBottom: 10 }}>
        Start drop {dropNum}
      </p>
      <p className="mut" style={{ fontSize: 12.5, lineHeight: 1.6, marginBottom: 12 }}>
        Nothing&rsquo;s open right now — search and the submission pile below stay off until a
        drop exists to pick into.
      </p>
      <form onSubmit={start} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <input
          className="settings-input"
          placeholder="Title (optional, changeable later)"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <button type="submit" className="btn btn-primary" disabled={starting}>
          {starting ? "Starting…" : `Start drop ${dropNum}`}
        </button>
      </form>
      {error && (
        <p className="notice error" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}

      {/* Spacing alone now, no divider line (2026-10-27 round — founder
          wasn't sure he liked the hairlines between sections in these
          cards: "maybe the small lines... should go as well"). */}
      <div style={{ marginTop: 18 }}>
        <ScheduleOpenField nextDropOpensAt={nextDropOpensAt} onChanged={onChanged} />
      </div>
    </div>
  );
}

/** Set a date for drop {dropNum} to open itself, no click needed
 * (2026-10-08 "drop control" round — the founder's own ask: "pick
 * actual dates and it s[h]ips automatically" for both ends of a drop,
 * not just shipping). Stored on the club (src/db/schema.ts's
 * clubs.nextDropOpensAt), since the drop itself doesn't exist until
 * the daily cron (src/app/api/cron/drops) actually starts it — once a
 * day, same precision as auto-ship, per the founder's own "thats
 * fine." */
function ScheduleOpenField({
  nextDropOpensAt,
  onChanged,
}: {
  nextDropOpensAt: string | null;
  onChanged: () => void;
}) {
  const [value, setValue] = useState(nextDropOpensAt ? toDatetimeLocalValue(nextDropOpensAt) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: string | null) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/schedule-open", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nextDropOpensAt: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't save that. Try again.");
        return;
      }
      onChanged();
    } catch {
      setError("Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span className="mut" style={{ fontSize: 11.5 }}>
        {nextDropOpensAt
          ? "Scheduled to open automatically — checked once a day:"
          : "Or schedule it to open itself later (optional):"}
      </span>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input
          type="datetime-local"
          className="settings-input"
          style={{ flex: 1, minWidth: 180 }}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          style={{ width: "auto", minHeight: 36, height: 36, padding: "0 14px", fontSize: 12 }}
          disabled={saving || !value}
          onClick={() => save(new Date(value).toISOString())}
        >
          {saving ? "Saving…" : "Schedule"}
        </button>
        {nextDropOpensAt && (
          <button
            type="button"
            className="link-btn"
            disabled={saving}
            onClick={() => {
              setValue("");
              save(null);
            }}
          >
            Clear
          </button>
        )}
      </div>
      {error && <p className="notice error">{error}</p>}
    </div>
  );
}

/** A canceled drop that's still eligible to be un-canceled, shown only
 * to curators (2026-10-08 "drop control" round — founder's explicit
 * "curator-only visibility" + "can be uncancelled" calls). Nothing
 * was ever deleted on cancel, so this is just flipping canceledAt back
 * off — src/app/api/overview/uncancel enforces the same "still the
 * true latest drop" guard this banner's own visibility already implies. */
function CanceledDropBanner({
  canceledDrop,
  onChanged,
}: {
  canceledDrop: { num: number; title: string | null; canceledBy: string | null; canceledAt: string };
  onChanged: () => void;
}) {
  const [uncanceling, setUncanceling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function uncancel() {
    setUncanceling(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/uncancel", { method: "POST" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't un-cancel that. Try again.");
        return;
      }
      onChanged();
    } catch {
      setError("Couldn't un-cancel that. Try again.");
    } finally {
      setUncanceling(false);
    }
  }

  return (
    <div className="ct-card gz-up" style={{ marginTop: 20 }}>
      <p className="label" style={{ marginBottom: 6 }}>
        Drop {canceledDrop.num} was canceled
      </p>
      <p className="mut" style={{ fontSize: 12, lineHeight: 1.6, marginBottom: 10 }}>
        {canceledDrop.title ? `"${canceledDrop.title}"` : `Drop ${canceledDrop.num}`}
        {canceledDrop.canceledBy && <> · canceled by {canceledDrop.canceledBy}</>} · its picks are
        still there, nothing was lost.
      </p>
      <button
        type="button"
        className="btn"
        style={{ width: "auto", minHeight: 32, height: 32, padding: "0 12px", fontSize: 11.5 }}
        disabled={uncanceling}
        onClick={uncancel}
      >
        {uncanceling ? "Un-canceling…" : `Un-cancel drop ${canceledDrop.num}`}
      </button>
      {error && (
        <p className="notice error" style={{ marginTop: 8 }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** `<input type="datetime-local">` wants `YYYY-MM-DDTHH:mm` in the
 * viewer's own local time, not an ISO string — this just reformats
 * one into the other for the field's initial value. */
function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "Fri Dec 11, 6:00 PM" in the viewer's own time zone. */
function formatShipDate(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * The open drop's one card (2026-12-05 one-scroll redesign — founder's
 * "one compact card: title with pencil to rename, one schedule line,
 * Ship button," and the four stat boxes folded into one status line).
 * Rename is the pencil next to the title; the ship date is one line
 * with Change, which opens the same date field as before; Ship/Cancel
 * are ShipDropCard, unchanged in behavior.
 */
function ManageDropCard({
  shipCandidate,
  statusLine,
  onChanged,
}: {
  shipCandidate: ShipCandidate;
  statusLine: string;
  onChanged: () => void;
}) {
  const { dropId, dropNum, title, startedBy, titleUpdatedBy, pickCount, scheduledShipAt } = shipCandidate;
  const [scheduling, setScheduling] = useState(false);
  const isClient = useIsClient();

  return (
    <div className="ct-card-emphasis gz-up" style={{ marginTop: 18 }} key={dropId}>
      <p className="label" style={{ marginBottom: 6 }}>
        Drop {String(dropNum).padStart(2, "0")} · open
      </p>

      <RenameDropField
        dropNum={dropNum}
        title={title}
        startedBy={startedBy}
        titleUpdatedBy={titleUpdatedBy}
        onChanged={onChanged}
      />

      <p className="mut" style={{ fontSize: 11, lineHeight: 1.5, marginTop: 6 }}>
        {statusLine}
      </p>

      <div className="ct-ship-line">
        {scheduling ? (
          <ScheduleShipField
            scheduledShipAt={scheduledShipAt}
            onChanged={onChanged}
            onClose={() => setScheduling(false)}
          />
        ) : (
          <>
            <span style={{ fontSize: 11.5, minWidth: 0 }}>
              {scheduledShipAt ? (
                <>
                  Ships <span style={{ color: "var(--accent)" }}>{isClient ? formatShipDate(scheduledShipAt) : "…"}</span>
                </>
              ) : (
                <span className="mut">No ship date. Ship it by hand below.</span>
              )}
            </span>
            <button type="button" className="link-btn" onClick={() => setScheduling(true)}>
              {scheduledShipAt ? "Change" : "Set date"}
            </button>
          </>
        )}
      </div>

      <div style={{ marginTop: 14 }}>
        <ShipDropCard dropNum={dropNum} pickCount={pickCount} onChanged={onChanged} />
      </div>
    </div>
  );
}

/** Any current curator can rename an open drop, any time before it
 * ships (founder's own answers: "whoever is a curator during the time
 * of the drop can rename it," "just before the drop, cant change
 * after" — this only ever renders inside the open drop's card, which is
 * what enforces the latter). 2026-12-05: the title itself is shown big
 * with a small pencil next to it instead of a separate Rename button. */
function RenameDropField({
  dropNum,
  title,
  startedBy,
  titleUpdatedBy,
  onChanged,
}: {
  dropNum: number;
  title: string | null;
  startedBy: string | null;
  titleUpdatedBy: string | null;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title ?? `Drop ${dropNum}`);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/rename", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: value.trim() || `Drop ${dropNum}` }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't rename that. Try again.");
        return;
      }
      setEditing(false);
      onChanged();
    } catch {
      setError("Couldn't rename that. Try again.");
    } finally {
      setSaving(false);
    }
  }

  // "last edited by" line — titleUpdatedBy wins once it's ever been
  // set (that's the more recent fact); startedBy otherwise. Just who,
  // no timestamp (founder's own call).
  const historyLine = titleUpdatedBy
    ? `renamed by ${titleUpdatedBy}`
    : startedBy
      ? `started by ${startedBy}`
      : null;

  if (!editing) {
    return (
      <div>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span className="ct-drop-title">{title ?? `Drop ${dropNum}`}</span>
          <button
            type="button"
            className="icon-btn icon-btn-sm"
            aria-label="Rename drop"
            onClick={() => {
              setValue(title ?? `Drop ${dropNum}`);
              setError(null);
              setEditing(true);
            }}
          >
            <PencilIcon />
          </button>
        </div>
        {historyLine && (
          <p className="mut" style={{ fontSize: 10.5, marginTop: 2 }}>
            {historyLine}
          </p>
        )}
      </div>
    );
  }

  return (
    <form
      style={{ display: "flex", flexDirection: "column", gap: 8 }}
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <input
        type="text"
        className="settings-input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={`Drop ${dropNum}`}
        aria-label="Drop name"
        autoFocus
      />
      {error && <p className="notice error">{error}</p>}
      <div style={{ display: "flex", gap: 8 }}>
        <button type="submit" className="link-btn" disabled={saving}>
          {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className="link-btn" disabled={saving} onClick={() => setEditing(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/**
 * The drop write-up (2026-10-16 "About this drop"; restyled 2026-12-05
 * to match the song thoughts — founder's "yes, match it": posts with a
 * thin line on the left, no box, small pencil/trash on your own, and an
 * underline field where Post shows once you type). Sits at the bottom
 * of the Drop tab. Shows on the public drop page, in the release email
 * (src/lib/messages.ts) and in the Spotify description.
 */
function DropBlurbCard({
  dropNum,
  dropNotes,
  onChanged,
}: {
  dropNum: number;
  dropNotes: Note[];
  onChanged: () => void;
}) {
  return (
    <section style={{ marginTop: 30 }}>
      <div className="ct-section-head">
        <span className="label" style={{ margin: 0 }}>
          Drop write-up
        </span>
        <span className="mut" style={{ fontSize: 10.5 }}>
          shows on the drop + Spotify
        </span>
      </div>
      <div style={{ marginTop: 12 }}>
        <BlurbFeed
          notes={dropNotes}
          placeholder={siteCopy.dropBlurbPlaceholder}
          renderBelowCompose={(draft) => (
            <SpotifyBlurbCounter dropNum={dropNum} dropNotes={dropNotes} draft={draft} />
          )}
          onCreate={async (text) => {
            const res = await fetch("/api/overview/drop-note", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error ?? "Couldn't post that. Try again.");
          }}
          onUpdate={async (id, text) => {
            const res = await fetch(`/api/overview/drop-note/${id}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ text }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error ?? "Couldn't save that. Try again.");
          }}
          onDelete={async (id) => {
            const res = await fetch(`/api/overview/drop-note/${id}`, { method: "DELETE" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error ?? "Couldn't delete that. Try again.");
          }}
          onChanged={onChanged}
        />
      </div>
    </section>
  );
}

/** Live character counter under the drop blurb's compose box
 * (2026-10-24 round — founder's own ask, after learning Spotify caps a
 * playlist description at 300 characters: "have a character counter
 * in the blurb writing and something saying 300 after is red and
 * saying will spotify description limit reached, or however
 * characters are left after the other auto inputs"). Counts the whole
 * combined blurb this drop would actually ship with — every existing
 * "About this drop" post plus whatever's still being typed, exactly
 * what spotifyDescription.ts's buildSpotifyDescription will send —
 * against the budget left over once the fixed "Drop N | project music
 * club" suffix is accounted for. Silent once there's nothing typed or
 * posted yet, so it doesn't show up as a stray "0 characters left" on
 * every empty drop. */
function SpotifyBlurbCounter({
  dropNum,
  dropNotes,
  draft,
}: {
  dropNum: number;
  dropNotes: Note[];
  draft: string;
}) {
  const existing = combineDropNotes(dropNotes);
  const draftTrimmed = draft.trim();
  const combined = draftTrimmed ? (existing ? `${existing} · ${draftTrimmed}` : draftTrimmed) : existing;
  if (!combined) return null;

  const remaining = spotifyBlurbBudget(dropNum) - combined.length;
  return (
    <p className={remaining < 0 ? "notice error" : "mut"} style={{ marginTop: 6, fontSize: 10.5 }}>
      {remaining < 0
        ? `Spotify's description limit reached — this will be trimmed by ${Math.abs(remaining)} character${
            Math.abs(remaining) === 1 ? "" : "s"
          }.`
        : `${remaining} character${remaining === 1 ? "" : "s"} left for Spotify's description.`}
    </p>
  );
}

/** A textarea that grows to fit whatever's typed (2026-10-16 — founder's
 * own ask). Resizes on every value change by measuring scrollHeight.
 * 2026-12-05: drawn as a single underline (.thought-input) instead of a
 * box, per the founder's pick for the thoughts/write-up compose field.
 * Autocorrect etc. stay off: iOS was swallowing repeated periods
 * (2026-10-16 report). */
function AutoGrowTextarea({
  value,
  onChange,
  placeholder,
  disabled,
  autoFocus,
  onSubmitShortcut,
  ariaLabel,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Cmd/Ctrl+Enter. */
  onSubmitShortcut?: () => void;
  ariaLabel?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      className="thought-input"
      rows={1}
      placeholder={placeholder}
      aria-label={ariaLabel ?? placeholder}
      value={value}
      disabled={disabled}
      autoFocus={autoFocus}
      autoCorrect="off"
      autoCapitalize="off"
      autoComplete="off"
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (onSubmitShortcut && e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          onSubmitShortcut();
        }
      }}
    />
  );
}

/** Everyone's posts, oldest first, then a compose field (2026-10-16
 * "feed of posts" model: every Post adds a new entry; the field clears
 * after). Shared by the drop write-up and every song's thoughts — only
 * the placeholder and the three API calls differ. 2026-12-05 restyle:
 * posts first, then the field; a thin line on the left, no box; Post
 * only appears once something's typed. */
function BlurbFeed({
  notes,
  placeholder,
  onCreate,
  onUpdate,
  onDelete,
  onChanged,
  renderBelowCompose,
  autoFocus,
  draft: draftProp,
  onDraftChange,
}: {
  notes: Note[];
  placeholder: string;
  onCreate: (text: string) => Promise<void>;
  onUpdate: (id: number, text: string) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onChanged: () => void;
  /** Extra UI under the field, given the live draft (the write-up's
   * Spotify character counter). */
  renderBelowCompose?: (draft: string) => React.ReactNode;
  autoFocus?: boolean;
  /** Pass both to keep an unposted draft outside this component (song
   * thoughts: switching songs closes this one, the draft survives). */
  draft?: string;
  onDraftChange?: (draft: string) => void;
}) {
  const [localDraft, setLocalDraft] = useState("");
  const draft = draftProp ?? localDraft;
  const setDraft = onDraftChange ?? setLocalDraft;
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function post() {
    const trimmed = draft.trim();
    if (!trimmed || posting) return;
    setPosting(true);
    setError(null);
    try {
      await onCreate(trimmed);
      setDraft("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't post that. Try again.");
    } finally {
      setPosting(false);
    }
  }

  return (
    <div className="thought-feed">
      {notes.map((n) => (
        <BlurbPost key={n.id} note={n} onUpdate={onUpdate} onDelete={onDelete} onChanged={onChanged} />
      ))}
      <div>
        <div className="thought-compose">
          <AutoGrowTextarea
            value={draft}
            onChange={setDraft}
            placeholder={placeholder}
            disabled={posting}
            autoFocus={autoFocus}
            onSubmitShortcut={post}
          />
          {draft.trim() && (
            <button type="button" className="link-btn" disabled={posting} onClick={post}>
              {posting ? "Posting…" : "Post"}
            </button>
          )}
        </div>
        {renderBelowCompose?.(draft)}
        {error && (
          <p className="notice error" style={{ marginTop: 6 }}>
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

/** One post in a BlurbFeed: the text, then "— name · 2h ago". The
 * viewer's own posts get a small pencil and trash (2026-12-05 — the
 * founder's pick over Edit/Delete text buttons). Pencil swaps the post
 * for a field with Save/Cancel; trash asks once before deleting, since
 * a post is enough work that a stray tap shouldn't lose it. "edited"
 * shows once updatedAt is more than a minute past createdAt. */
function BlurbPost({
  note,
  onUpdate,
  onDelete,
  onChanged,
}: {
  note: Note;
  onUpdate: (id: number, text: string) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(note.text);
  const [saving, setSaving] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isClient = useIsClient();

  const edited = new Date(note.updatedAt).getTime() - new Date(note.createdAt).getTime() > 60_000;

  async function save() {
    const trimmed = value.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      await onUpdate(note.id, trimmed);
      setEditing(false);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
  }

  async function doDelete() {
    setDeleting(true);
    setError(null);
    try {
      await onDelete(note.id);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't delete that. Try again.");
      setDeleting(false);
    }
  }

  if (confirmingDelete) {
    return (
      <div className="thought">
        <p style={{ fontSize: 12, lineHeight: 1.6 }}>Delete this post? This can&rsquo;t be undone.</p>
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          <button type="button" className="link-btn" style={{ color: "var(--err)" }} disabled={deleting} onClick={doDelete}>
            {deleting ? "Deleting…" : "Yes, delete it"}
          </button>
          <button
            type="button"
            className="link-btn"
            disabled={deleting}
            onClick={() => {
              setConfirmingDelete(false);
              setError(null);
            }}
          >
            Never mind
          </button>
        </div>
        {error && (
          <p className="notice error" style={{ marginTop: 8 }}>
            {error}
          </p>
        )}
      </div>
    );
  }

  if (editing) {
    return (
      <div className="thought">
        <AutoGrowTextarea value={value} onChange={setValue} disabled={saving} autoFocus onSubmitShortcut={save} ariaLabel="Edit post" />
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
          <button type="button" className="link-btn" disabled={saving || !value.trim()} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            className="link-btn"
            disabled={saving}
            onClick={() => {
              setValue(note.text);
              setEditing(false);
              setError(null);
            }}
          >
            Cancel
          </button>
          {error && <p className="notice error">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="thought">
      <div className="thought-text">{note.text}</div>
      <div className="thought-meta">
        <span style={{ color: "var(--role-curator)" }}>—</span>
        <RoleName name={note.curatorName} isCurator />
        <span className="mut">
          {isClient ? `· ${formatRelativeTime(new Date(note.createdAt))}` : ""}
          {edited ? " · edited" : ""}
        </span>
        {note.mine && (
          <>
            <button type="button" className="icon-btn icon-btn-sm" aria-label="Edit post" onClick={() => setEditing(true)}>
              <PencilIcon size={13} />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-sm"
              aria-label="Delete post"
              onClick={() => setConfirmingDelete(true)}
            >
              <TrashIcon size={13} />
            </button>
          </>
        )}
      </div>
      {error && (
        <p className="notice error" style={{ marginTop: 6 }}>
          {error}
        </p>
      )}
    </div>
  );
}

/** The other half of "pick actual dates and it ships automatically" —
 * the daily cron (src/app/api/cron/drops) ships this drop, same
 * auto-build-then-send path as a manual Ship click, once this date
 * passes. Once-a-day precision, not exact-minute — the founder's own
 * "thats fine" on that trade-off. */
function ScheduleShipField({
  scheduledShipAt,
  onChanged,
  onClose,
}: {
  scheduledShipAt: string | null;
  onChanged: () => void;
  /** Collapses the field back to the one-line "Ships …" view. */
  onClose?: () => void;
}) {
  const [value, setValue] = useState(scheduledShipAt ? toDatetimeLocalValue(scheduledShipAt) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(next: string | null) {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/schedule-ship", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduledShipAt: next }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't save that. Try again.");
        return;
      }
      onClose?.();
      onChanged();
    } catch {
      setError("Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <span className="mut" style={{ fontSize: 11.5 }}>
        {scheduledShipAt
          ? "Ships automatically — checked once a day:"
          : "Auto-ship date (optional — otherwise ship manually below):"}
      </span>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <input
          type="datetime-local"
          className="settings-input"
          style={{ flex: 1, minWidth: 180 }}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          type="button"
          className="btn"
          style={{ width: "auto", minHeight: 36, height: 36, padding: "0 14px", fontSize: 12 }}
          disabled={saving || !value}
          onClick={() => save(new Date(value).toISOString())}
        >
          {saving ? "Saving…" : "Set"}
        </button>
        {scheduledShipAt && (
          <button
            type="button"
            className="link-btn"
            disabled={saving}
            onClick={() => {
              setValue("");
              save(null);
            }}
          >
            Clear
          </button>
        )}
        {onClose && (
          <button type="button" className="link-btn" disabled={saving} onClick={onClose}>
            Cancel
          </button>
        )}
      </div>
      {error && <p className="notice error">{error}</p>}
    </div>
  );
}

/** How long a removed pick can be brought back before it's really gone. */
const UNDO_MS = 5000;

/**
 * "Songs in this drop" (2026-12-05 one-scroll redesign). One 2-line row
 * per pick (title; artist · who picked it) with two small icons: a
 * bubble that opens that song's thoughts right under it (count shown
 * when it has some; one song open at a time — founder's picks), and a
 * trash can. Remove is one tap with an Undo: the row hides at once and
 * the real DELETE only goes out after UNDO_MS, or straight away if the
 * curator removes another song, switches tab or leaves the page (sent
 * with keepalive so it still lands). Songs are added from the header
 * search — the line under the heading opens it.
 */
function SongsSection({
  hasOpenDrop,
  picks,
  songNotes,
  onChanged,
}: {
  hasOpenDrop: boolean;
  picks: Pick[];
  songNotes: Record<number, Note[]>;
  onChanged: () => void;
}) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const [hidden, setHidden] = useState<number[]>([]);
  const [pending, setPending] = useState<Pick | null>(null);
  const [toastError, setToastError] = useState<string | null>(null);
  const pendingRef = useRef<Pick | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function unhide(id: number) {
    setHidden((h) => h.filter((x) => x !== id));
  }

  async function commitRemove(pick: Pick, keepalive: boolean) {
    try {
      const res = await fetch(`/api/room/picks/${pick.id}`, { method: "DELETE", keepalive });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error ?? `Couldn't remove "${pick.title}". Try again.`);
      }
      onChanged();
    } catch (err) {
      if (keepalive) return;
      unhide(pick.id);
      setToastError(err instanceof Error ? err.message : `Couldn't remove "${pick.title}". Try again.`);
    }
  }

  function flush(keepalive = false) {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const p = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (p) void commitRemove(p, keepalive);
  }

  function remove(pick: Pick) {
    flush();
    setToastError(null);
    setHidden((h) => [...h, pick.id]);
    setOpenId((cur) => (cur === pick.id ? null : cur));
    pendingRef.current = pick;
    setPending(pick);
    timerRef.current = setTimeout(() => flush(), UNDO_MS);
  }

  function undo() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = null;
    const p = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (p) unhide(p.id);
  }

  // Leaving the page or this tab mid-Undo still removes the song.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  });
  useEffect(() => {
    const onHide = () => flushRef.current(true);
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flushRef.current(true);
    };
  }, []);

  const visible = picks.filter((p) => !hidden.includes(p.id));

  return (
    <section style={{ marginTop: 30 }}>
      <div className="ct-section-head">
        <span className="label" style={{ margin: 0 }}>
          Songs in this drop ({visible.length})
        </span>
      </div>
      {hasOpenDrop ? (
        <button type="button" className="ct-search-hint" onClick={openHeaderSearch}>
          ↑ Add songs from the search bar up top.
        </button>
      ) : (
        <p className="mut" style={{ fontSize: 11.5, margin: "10px 0 4px" }}>
          No drop is open. Start one above to add songs.
        </p>
      )}

      {visible.length === 0 ? (
        hasOpenDrop && (
          <div className="empty-state" style={{ padding: "12px 0" }}>
            {siteCopy.emptyPicksText}
          </div>
        )
      ) : (
        <PlayQueue
          songs={visible.map((p) => ({
            spotifyUri: p.spotifyUri,
            artworkUrl: p.artworkUrl,
            title: p.title,
            artist: p.artist,
            songId: p.id,
          }))}
        >
          {visible.map((p) => (
            <PickRow
              key={p.id}
              pick={p}
              notes={songNotes[p.id] ?? []}
              open={openId === p.id}
              onToggle={() => setOpenId((cur) => (cur === p.id ? null : p.id))}
              onRemove={() => remove(p)}
              onChanged={onChanged}
              draft={drafts[p.id] ?? ""}
              onDraftChange={(d) => setDrafts((all) => ({ ...all, [p.id]: d }))}
            />
          ))}
        </PlayQueue>
      )}

      {(pending || toastError) && (
        <div className="undo-toast gz-up" role="status">
          {toastError ? (
            <>
              <span>{toastError}</span>
              <button type="button" className="undo-toast-btn" onClick={() => setToastError(null)}>
                OK
              </button>
            </>
          ) : (
            <>
              <span className="undo-toast-text">Removed &ldquo;{pending?.title}&rdquo;</span>
              <button type="button" className="undo-toast-btn" onClick={undo}>
                Undo
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}

function PickRow({
  pick,
  notes,
  open,
  onToggle,
  onRemove,
  onChanged,
  draft,
  onDraftChange,
}: {
  pick: Pick;
  notes: Note[];
  open: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onChanged: () => void;
  draft: string;
  onDraftChange: (draft: string) => void;
}) {
  const count = notes.length;
  const panelId = `thoughts-${pick.id}`;

  return (
    <div className="ct-song-row">
      <div className="ct-song-main">
        <PlayableArt
          spotifyUri={pick.spotifyUri}
          artworkUrl={pick.artworkUrl}
          title={pick.title}
          artist={pick.artist}
          songId={pick.id}
        />
        <div className="ct-song-text">
          <div className="ct-song-title">{pick.title}</div>
          <div className="ct-song-sub">
            {pick.artist}
            {pick.curatorCredit && (
              <>
                {" · "}
                <span style={{ color: "var(--role-curator)" }}>{pick.curatorCredit}</span>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          className={`icon-btn${count > 0 || draft.trim() ? " on" : ""}${open ? " open" : ""}`}
          aria-label={`Thoughts on ${pick.title}${count > 0 ? ` (${count})` : ""}`}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <BubbleIcon />
          {count > 0 && <span>{count}</span>}
        </button>
        <button type="button" className="icon-btn" aria-label={`Remove ${pick.title}`} onClick={onRemove}>
          <TrashIcon />
        </button>
      </div>

      {open && (
        <div id={panelId} className="ct-song-thoughts">
          <BlurbFeed
            notes={notes}
            placeholder="Add a thought…"
            autoFocus={count === 0}
            draft={draft}
            onDraftChange={onDraftChange}
            onCreate={async (text) => {
              const res = await fetch("/api/overview/song-note", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ songId: pick.id, text }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error ?? "Couldn't post that. Try again.");
            }}
            onUpdate={async (id, text) => {
              const res = await fetch(`/api/overview/song-note/${id}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ text }),
              });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error ?? "Couldn't save that. Try again.");
            }}
            onDelete={async (id) => {
              const res = await fetch(`/api/overview/song-note/${id}`, { method: "DELETE" });
              const data = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(data.error ?? "Couldn't delete that. Try again.");
            }}
            onChanged={onChanged}
          />
        </div>
      )}
    </div>
  );
}

/** Songs listeners sent in, under the picks (2026-12-05 — founder's
 * "below the picks under a small Submissions label, each with Add").
 * Same 2-line rows; Add keeps the exact button it had (his ask: "i
 * want the add button to stay how it is now"). */
/** A submission only stores the link someone sent. When it's a
 * Spotify track link, turn it into the spotify:track:<id> form
 * PlayableArt plays; anything else (Apple, YouTube…) stays unplayable. */
function spotifyUriFromLink(link: string): string | null {
  const m = link.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]+)/);
  return m ? `spotify:track:${m[1]}` : null;
}

function SubmissionsSection({
  pile,
  hasOpenDrop,
  onAdded,
}: {
  pile: PileItem[];
  hasOpenDrop: boolean;
  onAdded: () => void;
}) {
  return (
    <section style={{ marginTop: 30 }}>
      <div className="ct-section-head">
        <span className="label" style={{ margin: 0 }}>
          Submissions ({pile.length})
        </span>
        <span className="mut" style={{ fontSize: 10.5 }}>
          sent in by listeners
        </span>
      </div>
      {/* Always-visible line, not an InfoTip (2026-10-13) — this is the
          one spot curators actually got stuck on. */}
      <p className="mut" style={{ fontSize: 11, margin: "10px 0 4px" }}>
        {siteCopy.pilePickHint}
      </p>
      {pile.length === 0 ? (
        <div className="empty-state" style={{ padding: "12px 0" }}>
          {siteCopy.emptyPileText}
        </div>
      ) : (
        <div>
          {pile.map((item) => (
            <PileRow key={item.id} item={item} hasOpenDrop={hasOpenDrop} onAdded={onAdded} />
          ))}
        </div>
      )}
    </section>
  );
}

function PileRow({
  item,
  hasOpenDrop,
  onAdded,
}: {
  item: PileItem;
  hasOpenDrop: boolean;
  onAdded: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const alreadyAdded = !!item.pulledAt;
  const isClient = useIsClient();

  async function quickAdd() {
    setAdding(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/quick-add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ submissionId: item.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Something went wrong. Try again.");
        return;
      }
      onAdded();
    } catch {
      setError("Something went wrong. Try again.");
    } finally {
      setAdding(false);
    }
  }

  const sub = [
    item.title && item.artist ? item.artist : null,
    `sent by ${item.submittedBy ?? "someone"}`,
    isClient ? formatRelativeTime(new Date(item.submittedAt)) : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="ct-song-row">
      <div className="ct-song-main">
        <PlayableArt
          spotifyUri={spotifyUriFromLink(item.link)}
          artworkUrl={item.artworkUrl}
          title={item.title ?? item.link}
          artist={item.artist ?? ""}
          songId={null}
        />
        <div className="ct-song-text">
          <div className="ct-song-title">{item.title && item.artist ? item.title : item.link}</div>
          <div className="ct-song-sub">{sub}</div>
        </div>
        {alreadyAdded ? (
          <span className="pile-added">Added ✓</span>
        ) : (
          <button
            type="button"
            className="btn"
            style={{ width: "auto", minHeight: 32, height: 32, padding: "0 12px", fontSize: 11.5, flexShrink: 0 }}
            onClick={quickAdd}
            disabled={adding || !hasOpenDrop}
            title={!hasOpenDrop ? "No drop in progress right now" : undefined}
          >
            {adding ? "Adding…" : "Add"}
          </button>
        )}
      </div>
      {error && (
        <p className="notice error" style={{ marginTop: 6 }}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * Only shows up at all when a shipped drop has no Spotify playlist yet
 * (2026-10-15 — founder's own ask: "build spotify playlist button in
 * curator since it will be resuable"). Normally that's just drop 1,
 * which shipped before the auto-build existed — once it's built, this
 * drop drops off the list (dropsMissingPlaylist comes from the server,
 * refreshed via onBuilt) and the whole card disappears once nothing's
 * left. Same build it does at ship time, just triggered manually here
 * instead of needing the old curl + ADMIN_SECRET backfill route.
 */
function MissingPlaylistCard({
  drops,
  onBuilt,
}: {
  drops: MissingPlaylistDrop[];
  onBuilt: () => void;
}) {
  return (
    <div className="ct-card gz-up" style={{ marginTop: 20 }}>
      <p className="label" style={{ marginBottom: 6 }}>
        Missing Spotify playlists
      </p>
      <p className="mut" style={{ fontSize: 11, marginBottom: 10 }}>
        These shipped without one — build it from the same picks, same as a normal ship.
      </p>
      <div className="roster-list">
        {drops.map((d) => (
          <BuildPlaylistRow key={d.num} drop={d} onBuilt={onBuilt} />
        ))}
      </div>
    </div>
  );
}

function BuildPlaylistRow({ drop, onBuilt }: { drop: MissingPlaylistDrop; onBuilt: () => void }) {
  const [state, setState] = useState<"idle" | "building" | "done" | "error">("idle");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{
    spotifyUrl: string;
    matchedCount: number;
    totalCount: number;
    unmatchedTitles: string[];
  } | null>(null);

  async function build() {
    setState("building");
    setError(null);
    try {
      const res = await fetch("/api/overview/build-playlist", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dropNum: drop.num }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't build it. Try again.");
        setState("error");
        return;
      }
      setResult(data);
      setState("done");
      onBuilt();
    } catch {
      setError("Couldn't build it. Try again.");
      setState("error");
    }
  }

  return (
    <div className="roster-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <span className="roster-name">{drop.title ?? `Drop ${drop.num}`}</span>
        {state !== "done" && (
          <button
            type="button"
            className="btn"
            style={{ width: "auto", minHeight: 32, height: 32, padding: "0 12px", fontSize: 11.5, flexShrink: 0 }}
            onClick={build}
            disabled={state === "building"}
          >
            {state === "building" ? "Building…" : "Build Spotify playlist"}
          </button>
        )}
      </div>
      {state === "done" && result && (
        <p className="mut" style={{ fontSize: 11.5, lineHeight: 1.6 }}>
          Done —{" "}
          <a href={result.spotifyUrl} target="_blank" rel="noreferrer">
            open it on Spotify <ExternalArrowIcon size={11.5} />
          </a>{" "}
          · matched {result.matchedCount} of {result.totalCount} songs.
          {result.unmatchedTitles.length > 0 && (
            <>
              {" "}
              Couldn&rsquo;t find: {result.unmatchedTitles.join(", ")}.
            </>
          )}
        </p>
      )}
      {state === "error" && error && <p className="notice error">{error}</p>}
    </div>
  );
}

type MoreKey = "curators" | "top10" | "options";

/**
 * The More tab's rarely used sections (2026-12-05: stacked rows with a
 * one-line description each, from the approved mockup; was a small
 * card grid since 2026-10-27). One open at a time: tapping an open row
 * closes it, tapping another switches. A row only shows when its
 * section has something in it.
 */
function MoreSection({
  roster,
  top10,
  publishedDrops,
  onChanged,
}: {
  roster: RosterCurator[];
  top10: Top10CardProps | null;
  publishedDrops: PublishedDropSummary[];
  onChanged: () => void;
}) {
  const [open, setOpen] = useState<MoreKey | null>(null);

  function toggle(key: MoreKey) {
    setOpen((cur) => (cur === key ? null : key));
  }

  const rows: { key: MoreKey; title: string; sub: string; show: boolean }[] = [
    { key: "curators", title: `Curators (${roster.length})`, sub: "who can pick songs", show: true },
    {
      key: "top10",
      title: "Subscriber Top 10",
      sub: top10
        ? `drop ${top10.dropNum} · ${top10.phase === "open" ? "voting open" : top10.phase === "closed" ? "voting closed" : "voting opens soon"}`
        : "",
      show: !!top10,
    },
    {
      key: "options",
      title: `Drop options (${publishedDrops.length})`,
      sub: "covers and Apple Music links",
      show: publishedDrops.length > 0,
    },
  ];

  return (
    <div className="more-rows">
      {rows
        .filter((r) => r.show)
        .map((r) => (
          <div key={r.key}>
            <button
              type="button"
              className={`more-row${open === r.key ? " active" : ""}`}
              aria-expanded={open === r.key}
              onClick={() => toggle(r.key)}
            >
              <span style={{ minWidth: 0 }}>
                <span className="more-row-title">{r.title}</span>
                <span className="more-row-sub">{r.sub}</span>
              </span>
              <span className="more-row-chev" aria-hidden="true">
                {open === r.key ? "▾" : "›"}
              </span>
            </button>

            {open === r.key && r.key === "curators" && (
              <div className="ct-card gz-up" style={{ marginTop: 8 }}>
                <div className="roster-list">
                  {roster.map((c) => (
                    <div key={c.id} className="roster-row">
                      <span className="roster-name">{c.name}</span>
                      <span className="roster-meta">
                        {c.picksThisCycle} this cycle · {c.picksLifetime} lifetime · joined {joinedLabel(c.joinedAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {open === r.key && r.key === "top10" && top10 && (
              <div className="ct-card gz-up" style={{ marginTop: 8 }}>
                <Top10Card {...top10} />
              </div>
            )}

            {/* Per-shipped-drop actions: cover download (2026-10-18) and
                the always-editable Apple Music link (2026-10-27). See
                DropOptionsRow below. */}
            {open === r.key && r.key === "options" && (
              <div className="ct-card gz-up" style={{ marginTop: 8 }}>
                <div className="roster-list">
                  {publishedDrops.map((d) => (
                    <DropOptionsRow key={d.num} drop={d} onChanged={onChanged} />
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
    </div>
  );
}

/**
 * One shipped drop's row inside "Drop options" — the cover Download
 * button (just a redesigned link, same href/download attribute as
 * before: 2026-10-27 founder's own ask, "i dont like how its just
 * underlined") plus the Apple Music link, shown as a compact status
 * word rather than the full URL (founder's own pick, "option 2" from
 * the mockup) with an Edit/+ Add pill that swaps to the same
 * input+Save/Cancel pattern RenameDropField above already uses. An
 * empty Save clears the link back to unset, same as leaving it blank
 * at ship time.
 */
function DropOptionsRow({ drop, onChanged }: { drop: PublishedDropSummary; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(drop.appleUrl ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const res = await fetch("/api/overview/apple-link", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dropNum: drop.num, appleUrl: value.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error ?? "Couldn't save that. Try again.");
        return;
      }
      setEditing(false);
      onChanged();
    } catch {
      setError("Couldn't save that. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="roster-row" style={{ flexDirection: "column", alignItems: "stretch", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
        <span className="roster-name">
          Drop {drop.num}
          {drop.title ? ` — ${drop.title}` : ""}
        </span>
        <a
          href={dropCoverPath(drop.num)}
          download={`drop-${drop.num}-cover.jpg`}
          className="cover-download-btn"
        >
          <DownloadIcon /> Download
        </a>
      </div>

      {!editing ? (
        <div className="apple-link-status">
          <span className={`apple-link-status-text${drop.appleUrl ? " set" : ""}`}>
            {drop.appleUrl ? "Apple Music ✓" : "Apple Music — not set"}
          </span>
          <button
            type="button"
            className="apple-link-edit-btn"
            onClick={() => {
              setValue(drop.appleUrl ?? "");
              setError(null);
              setEditing(true);
            }}
          >
            {drop.appleUrl ? "Edit" : "+ Add"}
          </button>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          <input
            type="text"
            className="settings-input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder="https://music.apple.com/..."
          />
          {error && <p className="notice error">{error}</p>}
          <div style={{ display: "flex", gap: 10 }}>
            <button
              type="button"
              className="btn"
              style={{ width: "auto", minHeight: 32, height: 32, padding: "0 12px", fontSize: 11.5 }}
              disabled={saving}
              onClick={save}
            >
              {saving ? "Saving…" : "Save"}
            </button>
            <button type="button" className="link-btn" disabled={saving} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
