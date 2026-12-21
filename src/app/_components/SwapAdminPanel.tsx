"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

/**
 * Admin → Song swap (2026-12-21). Jacob's controls: the prompt bank
 * (love / maybe / pass; rounds draw at random from the loved ones),
 * rounds (make one, swap the next prompt during the break, change or
 * extend dates, build the playlist, send the messages), and moderation
 * (remove a song, take a player out). Every button posts one action to
 * /api/admin/swap.
 */

type Prompt = { id: number; text: string; status: "love" | "maybe" | "pass" };
type Entry = { id: number; memberId: number; who: string; title: string; artist: string };
type Round = {
  id: number;
  num: number;
  prompt: string;
  isTest: boolean;
  phase: "upcoming" | "submitting" | "voting" | "results";
  opensAt: string;
  votingAt: string;
  closesAt: string;
  spotifyUrl: string | null;
  openNotifiedAt: string | null;
  votingNotifiedAt: string | null;
  voters: number;
  entries: Entry[];
};
type Blocked = { memberId: number; name: string | null; email: string | null };

export type SwapAdminProps = {
  prompts: Prompt[];
  rounds: Round[];
  blocked: Blocked[];
  inviteUrl: string;
  isPublic: boolean;
};

const PHASE: Record<Round["phase"], string> = {
  upcoming: "waiting to open",
  submitting: "taking songs",
  voting: "voting",
  results: "results out",
};

/** ISO → the value a datetime-local input wants, in local time. */
function toLocal(iso: string) {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : undefined);

async function act(body: Record<string, unknown>) {
  const res = await fetch("/api/admin/swap", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string };
  if (!res.ok) throw new Error(data.error || "That didn't work. Try again.");
  return data;
}

export default function SwapAdminPanel(p: SwapAdminProps) {
  const router = useRouter();
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(body: Record<string, unknown>, done?: (d: Record<string, unknown>) => string) {
    setBusy(true);
    setErr("");
    setMsg("");
    try {
      const d = await act(body);
      setMsg(done ? done(d) : "Saved.");
      router.refresh();
    } catch (e) {
      setErr((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <div className="swap-admin">
      <section className="swap-admin-card">
        <div className="label">Status</div>
        <p className="mut" style={{ fontSize: 12, lineHeight: 1.6 }}>
          {p.isPublic
            ? "Song swap is live: everyone sees the tab, and round texts/emails go out."
            : "Hidden: only you see the tab, no texts/emails go out, and test rounds show on /swap. Anyone with the link can still play. Ask Claude to launch it when you're ready."}
        </p>
        <div className="swap-inline">
          <input readOnly value={p.inviteUrl} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} />
          <button
            type="button"
            className="btn"
            onClick={() => navigator.clipboard.writeText(p.inviteUrl).then(() => setMsg("Invite link copied."), () => setErr("Couldn't copy. Select the link and copy it."))}
          >
            Copy invite link
          </button>
          <Link href="/swap" className="btn">Open /swap</Link>
        </div>
      </section>

      {(msg || err) && (
        <p className={`notice${err ? " error" : ""}`} role="status" style={{ position: "sticky", top: 8, zIndex: 2 }}>
          {err || msg}
        </p>
      )}

      <NewRound hasReal={p.rounds.some((r) => !r.isTest)} busy={busy} run={run} />

      <section className="swap-admin-card">
        <div className="label">Rounds</div>
        {p.rounds.length === 0 && <p className="empty-state">No rounds yet.</p>}
        {p.rounds.map((r) => (
          <RoundCard key={r.id} r={r} busy={busy} run={run} />
        ))}
      </section>

      <Prompts prompts={p.prompts} busy={busy} run={run} />

      <section className="swap-admin-card">
        <div className="label">Players taken out</div>
        {p.blocked.length === 0 ? (
          <p className="mut" style={{ fontSize: 12 }}>Nobody. Use &ldquo;Take player out&rdquo; on a song to remove someone.</p>
        ) : (
          p.blocked.map((b) => (
            <div className="roster-row" key={b.memberId}>
              <span className="roster-name">{b.name || b.email || `member ${b.memberId}`}</span>
              <button type="button" className="link-btn" disabled={busy} onClick={() => run({ action: "block", memberId: b.memberId, blocked: false }, () => "They can play again.")}>
                Let back in
              </button>
            </div>
          ))
        )}
        <p className="mut" style={{ fontSize: 11.5, marginTop: 10 }}>
          There are no passcodes to reset: players sign in with a code sent to their email, so a new code is always one tap away on /account.
        </p>
      </section>
    </div>
  );
}

type Run = (body: Record<string, unknown>, done?: (d: Record<string, unknown>) => string) => Promise<void>;

function NewRound({ hasReal, busy, run }: { hasReal: boolean; busy: boolean; run: Run }) {
  const [prompt, setPrompt] = useState("");
  const [opensAt, setOpensAt] = useState(() => toLocal(new Date().toISOString()));
  const [isTest, setIsTest] = useState(!hasReal);

  async function random() {
    try {
      const d = await act({ action: "randomPrompt" });
      setPrompt((d.prompt as string) || "");
    } catch {
      /* leave it blank: blank also means random */
    }
  }

  return (
    <section className="swap-admin-card">
      <div className="label">New round</div>
      <p className="mut" style={{ fontSize: 12, lineHeight: 1.6 }}>
        2.5 weeks to add songs, 1 week to vote. After a real round&rsquo;s reveal the next one lines itself up half a week later with a random loved prompt, so you only need this for the first round, test rounds, or a one-off.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run({ action: "createRound", prompt, opensAt: fromLocal(opensAt), isTest }, (d) => `Made ${isTest ? "test round" : "round"} ${Math.abs(d.num as number)}.`).then(() => setPrompt(""));
        }}
      >
        <div className="swap-inline">
          <input id="swap-new-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Prompt (blank = random loved prompt)" aria-label="Prompt" maxLength={140} />
          <button type="button" className="btn" onClick={random}>Pick random</button>
        </div>
        <div className="swap-inline" style={{ alignItems: "center" }}>
          <label className="mut" htmlFor="swap-new-opens" style={{ fontSize: 12 }}>Opens</label>
          <input id="swap-new-opens" type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} />
          <label style={{ fontSize: 12, display: "flex", gap: 6, alignItems: "center" }}>
            <input id="swap-new-test" type="checkbox" checked={isTest} onChange={(e) => setIsTest(e.target.checked)} />
            Test round
          </label>
          <button type="submit" className="btn btn-primary" disabled={busy}>Make round</button>
        </div>
      </form>
    </section>
  );
}

function RoundCard({ r, busy, run }: { r: Round; busy: boolean; run: Run }) {
  const [prompt, setPrompt] = useState(r.prompt);
  const [opensAt, setOpensAt] = useState(toLocal(r.opensAt));
  const [votingAt, setVotingAt] = useState(toLocal(r.votingAt));
  const [closesAt, setClosesAt] = useState(toLocal(r.closesAt));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const label = r.isTest ? `Test round ${Math.abs(r.num)}` : `Round ${r.num}`;

  return (
    <div className="swap-admin-round">
      <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <strong style={{ fontSize: 13 }}>
          <Link href={`/swap/${r.num}`}>{label}</Link>
        </strong>
        <span className="mut" style={{ fontSize: 11.5 }}>
          {PHASE[r.phase]} · {r.entries.length} song{r.entries.length === 1 ? "" : "s"} · {r.voters} voted
        </span>
      </div>
      {r.phase === "upcoming" && (
        <p className="mut" style={{ fontSize: 11.5, margin: "6px 0 0" }}>Players can&rsquo;t see this prompt yet. Swap it here if you don&rsquo;t like it.</p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run({ action: "updateRound", id: r.id, prompt, opensAt: fromLocal(opensAt), votingAt: fromLocal(votingAt), closesAt: fromLocal(closesAt) });
        }}
      >
        <div className="swap-inline">
          <input id={`swap-prompt-${r.id}`} value={prompt} onChange={(e) => setPrompt(e.target.value)} aria-label="Prompt" maxLength={140} />
          {r.phase === "upcoming" && (
            <button
              type="button"
              className="btn"
              onClick={async () => {
                try {
                  const d = await act({ action: "randomPrompt" });
                  if (d.prompt) setPrompt(d.prompt as string);
                } catch {
                  /* keep the current one */
                }
              }}
            >
              Another random
            </button>
          )}
        </div>
        <div className="swap-dates">
          <label>
            Opens <input id={`swap-opens-${r.id}`} type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} />
          </label>
          <label>
            Voting <input id={`swap-voting-${r.id}`} type="datetime-local" value={votingAt} onChange={(e) => setVotingAt(e.target.value)} />
          </label>
          <label>
            Reveal <input id={`swap-closes-${r.id}`} type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} />
          </label>
        </div>
        <div className="swap-actions">
          <button type="submit" className="btn btn-primary" disabled={busy}>Save round</button>
          {(r.phase === "voting" || r.phase === "results") && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => run({ action: "buildPlaylist", id: r.id }, (d) => `Playlist built: ${d.matched} of ${d.total} songs found on Spotify.`)}
            >
              {r.spotifyUrl ? "Rebuild playlist" : "Build playlist"}
            </button>
          )}
          {r.spotifyUrl && (
            <a href={r.spotifyUrl} target="_blank" rel="noreferrer" className="link-btn">
              Playlist
            </a>
          )}
          {r.phase === "submitting" && !r.openNotifiedAt && (
            <button type="button" className="btn" disabled={busy} onClick={() => run({ action: "notify", id: r.id, kindOfMessage: "open" }, (d) => `Sent to ${d.sent} people.`)}>
              Send &ldquo;round open&rdquo; now
            </button>
          )}
          {r.phase === "voting" && !r.votingNotifiedAt && (
            <button type="button" className="btn" disabled={busy} onClick={() => run({ action: "notify", id: r.id, kindOfMessage: "voting" }, (d) => `Sent to ${d.sent} people.`)}>
              Send &ldquo;time to vote&rdquo; now
            </button>
          )}
          {confirmDelete ? (
            <>
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run({ action: "deleteRound", id: r.id }, () => `${label} deleted.`)}>
                Delete {label.toLowerCase()} and its songs, votes and comments
              </button>
              <button type="button" className="link-btn" onClick={() => setConfirmDelete(false)}>Keep it</button>
            </>
          ) : (
            <button type="button" className="link-btn" onClick={() => setConfirmDelete(true)}>Delete round</button>
          )}
        </div>
      </form>
      {r.entries.length > 0 && (
        <div className="roster-list" style={{ marginTop: 10 }}>
          {r.entries.map((e) => (
            <div className="roster-row" key={e.id} style={{ flexWrap: "wrap" }}>
              <span className="roster-name" style={{ minWidth: 0 }}>
                {e.title} <span className="mut">· {e.artist}</span>
              </span>
              <span className="roster-meta" style={{ display: "flex", gap: 10, alignItems: "center" }}>
                {e.who}
                <button type="button" className="link-btn" disabled={busy} onClick={() => run({ action: "removeEntry", id: e.id }, () => "Song removed.")}>
                  Remove song
                </button>
                <button type="button" className="link-btn" disabled={busy} onClick={() => run({ action: "block", memberId: e.memberId, blocked: true }, () => `${e.who} is out of song swap.`)}>
                  Take player out
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Prompts({ prompts, busy, run }: { prompts: Prompt[]; busy: boolean; run: Run }) {
  const [paste, setPaste] = useState("");
  const [show, setShow] = useState<"all" | Prompt["status"]>("all");
  const count = (s: Prompt["status"]) => prompts.filter((x) => x.status === s).length;
  const list = prompts.filter((x) => show === "all" || x.status === show);
  const order = { love: 0, maybe: 1, pass: 2 };

  return (
    <section className="swap-admin-card">
      <div className="label">Prompts</div>
      <p className="mut" style={{ fontSize: 12, lineHeight: 1.6 }}>
        New rounds draw at random from the loved ones they haven&rsquo;t used yet. Brainstorm in your prompt page, press &ldquo;Copy loved list&rdquo; there, and paste here.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!paste.trim()) return;
          run({ action: "addPrompts", text: paste }, (d) => `Added ${d.added} prompt${d.added === 1 ? "" : "s"} as loved.`).then(() => setPaste(""));
        }}
      >
        <textarea
          id="swap-paste-prompts"
          className="swap-admin-paste"
          value={paste}
          onChange={(e) => setPaste(e.target.value)}
          rows={3}
          placeholder={"One prompt per line\n- driving at night\n- a color in the title"}
          aria-label="Prompts to add"
        />
        <button type="submit" className="btn btn-primary" disabled={busy || !paste.trim()} style={{ marginTop: 8 }}>
          Add as loved
        </button>
      </form>
      <div className="swap-inline" role="group" aria-label="Show prompts">
        {(["all", "love", "maybe", "pass"] as const).map((s) => (
          <button key={s} type="button" className={`swap-vote${show === s ? " on" : ""}`} aria-pressed={show === s} onClick={() => setShow(s)}>
            {s === "all" ? `all · ${prompts.length}` : `${s === "love" ? "loved" : s === "pass" ? "passed" : "maybe"} · ${count(s)}`}
          </button>
        ))}
      </div>
      <div className="roster-list" style={{ marginTop: 10 }}>
        {list.length === 0 && <p className="mut" style={{ fontSize: 12 }}>Nothing here yet.</p>}
        {list
          .slice()
          .sort((a, b) => order[a.status] - order[b.status])
          .map((x) => (
            <div className="roster-row" key={x.id} style={{ flexWrap: "wrap" }}>
              <span className="roster-name" style={{ minWidth: 0, color: x.status === "pass" ? "var(--mut)" : undefined }}>{x.text}</span>
              <span className="roster-meta" style={{ display: "flex", gap: 4 }}>
                {(["love", "maybe", "pass"] as const).map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={`swap-vote${x.status === s ? " on" : ""}`}
                    aria-pressed={x.status === s}
                    disabled={busy}
                    onClick={() => x.status !== s && run({ action: "setPrompt", id: x.id, status: s })}
                  >
                    {s}
                  </button>
                ))}
                <button type="button" className="link-btn" aria-label={`Delete prompt ${x.text}`} disabled={busy} onClick={() => run({ action: "deletePrompt", id: x.id }, () => "Prompt deleted.")}>
                  ✕
                </button>
              </span>
            </div>
          ))}
      </div>
    </section>
  );
}
