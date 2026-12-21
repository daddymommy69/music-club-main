"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import PlayableArt from "./PlayableArt";
import FallbackImg from "./FallbackImg";
import { PlayQueue } from "./NowPlayingProvider";
import { spotifyTrackIdFromUri } from "@/lib/spotifyId";
import { userHref } from "@/lib/userHref";
import { roundLabel } from "@/lib/swapRules";

/**
 * Song swap's round card (2026-12-21, src/lib/swap.ts). One component,
 * four phases: waiting for the round to open, taking songs, voting
 * (shuffled, no names), and the reveal (ranked, names, comments). The
 * server already strips names from anything before the reveal, so this
 * never has them to leak.
 */

type Song = {
  id: number;
  title: string;
  artist: string;
  link: string | null;
  spotifyUri: string | null;
  artworkUrl: string | null;
  mine: boolean;
  myVote: boolean;
  myComment: string;
};
type Result = Song & {
  rank: number;
  points: number;
  by: { name: string; slug: string | null };
  comments: { name: string; slug: string | null; text: string }[];
};
export type SwapRoundProps = {
  round: { id: number; num: number; prompt: string; isTest: boolean; opensAt: string; votingAt: string; closesAt: string; spotifyUrl: string | null };
  phase: "upcoming" | "submitting" | "voting" | "results";
  songCount: number;
  myEntry: { title: string; artist: string; link: string | null; artworkUrl: string | null } | null;
  songs: Song[];
  votesLeft: number;
  results: Result[];
  signedIn: boolean;
  blocked: boolean;
};

function when(iso: string) {
  return new Date(iso).toLocaleString(undefined, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function untilText(iso: string) {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "any minute now";
  const h = ms / 36e5;
  if (h < 1) return "in under an hour";
  if (h < 48) return `in ${Math.round(h)} hours`;
  return `in ${Math.round(h / 24)} days`;
}

function songLinks(s: { title: string; artist: string; link: string | null; spotifyUri: string | null }) {
  const id = spotifyTrackIdFromUri(s.spotifyUri);
  const q = encodeURIComponent(`${s.title} ${s.artist}`);
  const links: { label: string; href: string }[] = [];
  if (id) links.push({ label: "spotify", href: `https://open.spotify.com/track/${id}` });
  links.push({
    label: "apple music",
    href: s.link && /(^|\.)apple\.com\//.test(s.link.replace(/^https?:\/\//, "")) ? s.link : `https://music.apple.com/us/search?term=${q}`,
  });
  if (s.link && /youtu\.?be/.test(s.link)) links.push({ label: "youtube", href: s.link });
  return links;
}

async function post(url: string, body: unknown, method = "POST") {
  const res = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new Error(data.error || "That didn't work. Try again.");
  return data;
}

export default function SwapRound(p: SwapRoundProps) {
  const { round, phase } = p;
  return (
    <section className="swap-round gz-up">
      <div className="label" style={{ marginBottom: 6 }}>
        {roundLabel(round)}
        {phase === "submitting" && " · taking songs"}
        {phase === "voting" && " · voting"}
        {phase === "results" && " · results"}
      </div>
      {phase === "upcoming" ? (
        <>
          <h2 className="swap-prompt">the prompt is a surprise</h2>
          <p className="mut swap-when">
            Opens {when(round.opensAt)} ({untilText(round.opensAt)}).
          </p>
        </>
      ) : (
        <h2 className="swap-prompt">{round.prompt}</h2>
      )}

      {phase === "submitting" && <Submitting {...p} />}
      {phase === "voting" && <Voting {...p} />}
      {phase === "results" && <Results {...p} />}
    </section>
  );
}

function Art({ src }: { src: string | null }) {
  return src ? (
    <FallbackImg src={src} alt="" className="track-row-art" fallbackClassName="track-row-art track-row-art-empty" />
  ) : (
    <div className="track-row-art track-row-art-empty" aria-hidden="true" />
  );
}

function Notice({ error }: { error: string }) {
  return error ? <p className="notice error" style={{ marginTop: 10 }}>{error}</p> : null;
}

function Submitting(p: SwapRoundProps) {
  const router = useRouter();
  const [picking, setPicking] = useState(!p.myEntry);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function withdraw() {
    setBusy(true);
    setError("");
    try {
      await post("/api/swap/entry", { roundId: p.round.id }, "DELETE");
      setPicking(true);
      router.refresh();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  }

  return (
    <>
      <p className="mut swap-when">
        Add one song by {when(p.round.votingAt)} ({untilText(p.round.votingAt)}). {p.songCount} song
        {p.songCount === 1 ? "" : "s"} in so far.
      </p>
      {!p.signedIn ? null : p.blocked ? (
        <p className="notice">You&rsquo;ve been taken out of song swap. Ask Jacob if that&rsquo;s a mistake.</p>
      ) : (
        <>
          {p.myEntry && (
            <div className="swap-mine">
              <div className="label" style={{ marginBottom: 8 }}>Your song (only you can see this)</div>
              <div className="swap-row">
                <Art src={p.myEntry.artworkUrl} />
                <div className="swap-row-body">
                  <div className="track-title">{p.myEntry.title}</div>
                  <div className="mut" style={{ fontSize: 11.5 }}>{p.myEntry.artist}</div>
                </div>
              </div>
              {!picking && (
                <div className="swap-actions">
                  <button type="button" className="btn" onClick={() => setPicking(true)}>Swap it</button>
                  <button type="button" className="link-btn" onClick={withdraw} disabled={busy}>Take it back</button>
                </div>
              )}
            </div>
          )}
          {picking && (
            <SongPicker
              roundId={p.round.id}
              onDone={() => {
                setPicking(false);
                router.refresh();
              }}
              onCancel={p.myEntry ? () => setPicking(false) : undefined}
            />
          )}
          <Notice error={error} />
        </>
      )}
    </>
  );
}

type SearchHit = { id: string; title: string; artist: string; album: string | null; artworkUrl: string | null };

function SongPicker({ roundId, onDone, onCancel }: { roundId: number; onDone: () => void; onCancel?: () => void }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [searched, setSearched] = useState(false);
  const [link, setLink] = useState("");
  const [needsNames, setNeedsNames] = useState(false);
  const [title, setTitle] = useState("");
  const [artist, setArtist] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function search(e: React.FormEvent) {
    e.preventDefault();
    if (q.trim().length < 2) return setError("Type a song or artist first.");
    setError("");
    setBusy(true);
    try {
      const res = await fetch(`/api/swap/search?q=${encodeURIComponent(q.trim())}`);
      const data = (await res.json()) as { results?: SearchHit[]; unavailable?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || "Search didn't work.");
      if (data.unavailable) setError("Search is down right now. Paste a link instead.");
      setHits(data.results ?? []);
      setSearched(true);
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  }

  async function submit(body: Record<string, string>) {
    setBusy(true);
    setError("");
    try {
      await post("/api/swap/entry", { roundId, ...body });
      onDone();
    } catch (err) {
      const msg = (err as Error).message;
      if (/title and artist/i.test(msg)) setNeedsNames(true);
      setError(msg);
    }
    setBusy(false);
  }

  function submitLink(e: React.FormEvent) {
    e.preventDefault();
    if (!link.trim()) return setError("Paste a link first.");
    if (needsNames && (!title.trim() || !artist.trim())) return setError("Add the title and artist.");
    submit({ link: link.trim(), ...(needsNames ? { title: title.trim(), artist: artist.trim() } : {}) });
  }

  return (
    <div className="swap-picker">
      <form onSubmit={search} className="swap-inline" noValidate>
        <input
          id="swap-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search for a song"
          aria-label="Search for a song"
          autoComplete="off"
        />
        <button type="submit" className="btn btn-primary" disabled={busy}>Search</button>
      </form>
      {hits.length > 0 && (
        <div className="swap-hits">
          {hits.map((h) => (
            <button key={h.id} type="button" className="swap-hit" disabled={busy} onClick={() => submit({ spotifyId: h.id })}>
              <Art src={h.artworkUrl} />
              <span className="swap-row-body">
                <span className="track-title">{h.title}</span>
                <span className="mut" style={{ fontSize: 11.5 }}>
                  {h.artist}
                  {h.album ? ` · ${h.album}` : ""}
                </span>
              </span>
              <span className="swap-hit-add">pick</span>
            </button>
          ))}
        </div>
      )}
      {searched && hits.length === 0 && !error && <p className="mut" style={{ fontSize: 12, marginTop: 8 }}>Nothing found. Try other words, or paste a link.</p>}

      <form onSubmit={submitLink} className="swap-link" noValidate>
        <label className="mut" htmlFor="swap-link" style={{ fontSize: 11.5 }}>
          Or paste a Spotify, Apple Music or YouTube link
        </label>
        <div className="swap-inline">
          <input id="swap-link" value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://…" inputMode="url" autoComplete="off" />
          <button type="submit" className="btn" disabled={busy}>Add</button>
        </div>
        {needsNames && (
          <div className="swap-inline">
            <input id="swap-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Song title" aria-label="Song title" />
            <input id="swap-artist" value={artist} onChange={(e) => setArtist(e.target.value)} placeholder="Artist" aria-label="Artist" />
          </div>
        )}
      </form>
      <Notice error={error} />
      {onCancel && (
        <button type="button" className="link-btn" onClick={onCancel} style={{ marginTop: 8 }}>
          Keep my song
        </button>
      )}
    </div>
  );
}

function Voting(p: SwapRoundProps) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<number | null>(null);
  const [votesLeft, setVotesLeft] = useState(p.votesLeft);
  const [votes, setVotes] = useState<Record<number, boolean>>(Object.fromEntries(p.songs.map((s) => [s.id, s.myVote])));
  const canAct = p.signedIn && !p.blocked;

  async function vote(id: number) {
    const on = !votes[id];
    setBusy(id);
    setError("");
    try {
      const data = (await post("/api/swap/vote", { entryId: id, on })) as { votesLeft: number };
      setVotes((v) => ({ ...v, [id]: on }));
      setVotesLeft(data.votesLeft);
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(null);
  }

  return (
    <>
      <p className="mut swap-when">
        Listen, then pick up to 3 favorites by {when(p.round.closesAt)} ({untilText(p.round.closesAt)}). Names come out at the reveal.
      </p>
      {p.round.spotifyUrl && (
        <a className="btn btn-spotify" href={p.round.spotifyUrl} target="_blank" rel="noreferrer" style={{ marginBottom: 14 }}>
          Open the playlist on Spotify
        </a>
      )}
      {!p.signedIn ? (
        <p className="notice">Sign in above to listen and vote.</p>
      ) : (
        <>
          {canAct && (
            <p className="swap-votes-left">
              {votesLeft} vote{votesLeft === 1 ? "" : "s"} left
            </p>
          )}
          <Notice error={error} />
          <PlayQueue songs={p.songs.map((s) => ({ songId: null, spotifyUri: s.spotifyUri, artworkUrl: s.artworkUrl, title: s.title, artist: s.artist }))}>
            <div className="swap-list">
              {p.songs.map((s) => (
                <div className="swap-item" key={s.id}>
                  <div className="swap-row">
                    <PlayableArt spotifyUri={s.spotifyUri} artworkUrl={s.artworkUrl} title={s.title} artist={s.artist} songId={null} />
                    <div className="swap-row-body">
                      <div className="track-title">{s.title}</div>
                      <div className="mut" style={{ fontSize: 11.5 }}>{s.artist}</div>
                      <SongLinks s={s} />
                    </div>
                    {s.mine ? (
                      <span className="swap-yours">your song</span>
                    ) : canAct ? (
                      <button
                        type="button"
                        className={`swap-vote${votes[s.id] ? " on" : ""}`}
                        aria-pressed={!!votes[s.id]}
                        disabled={busy === s.id || (!votes[s.id] && votesLeft === 0)}
                        onClick={() => vote(s.id)}
                      >
                        {votes[s.id] ? "★ voted" : "☆ vote"}
                      </button>
                    ) : null}
                  </div>
                  {canAct && <CommentBox entryId={s.id} initial={s.myComment} onSaved={() => router.refresh()} />}
                </div>
              ))}
            </div>
          </PlayQueue>
        </>
      )}
    </>
  );
}

function CommentBox({ entryId, initial, onSaved }: { entryId: number; initial: string; onSaved: () => void }) {
  const [text, setText] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [state, setState] = useState("");
  async function save() {
    if (text.trim() === saved.trim()) return;
    setState("saving…");
    try {
      await post("/api/swap/comment", { entryId, text });
      setSaved(text);
      setState("saved, shown at the reveal");
      onSaved();
    } catch (e) {
      setState((e as Error).message);
    }
  }
  return (
    <div className="swap-comment">
      <textarea
        id={`swap-comment-${entryId}`}
        value={text}
        maxLength={400}
        rows={1}
        onChange={(e) => setText(e.target.value)}
        onBlur={save}
        placeholder="Add a comment"
        aria-label="Comment on this song"
      />
      {state && <span className="mut" style={{ fontSize: 11 }}>{state}</span>}
    </div>
  );
}

function SongLinks({ s }: { s: { title: string; artist: string; link: string | null; spotifyUri: string | null } }) {
  return (
    <div className="swap-links">
      {songLinks(s).map((l) => (
        <a key={l.label} href={l.href} target="_blank" rel="noreferrer">
          {l.label}
        </a>
      ))}
    </div>
  );
}

function Results(p: SwapRoundProps) {
  return (
    <>
      <p className="mut swap-when">
        Revealed {when(p.round.closesAt)}. {p.results.length} song{p.results.length === 1 ? "" : "s"}.
      </p>
      {p.round.spotifyUrl && (
        <a className="btn btn-spotify" href={p.round.spotifyUrl} target="_blank" rel="noreferrer" style={{ marginBottom: 14 }}>
          Open the playlist on Spotify
        </a>
      )}
      {p.results.length === 0 ? (
        <p className="empty-state">Nobody added a song this round.</p>
      ) : (
        <PlayQueue songs={p.results.map((s) => ({ songId: null, spotifyUri: s.spotifyUri, artworkUrl: s.artworkUrl, title: s.title, artist: s.artist }))}>
          <div className="swap-list">
            {p.results.map((s) => (
              <div className={`swap-item${s.rank === 1 ? " swap-winner" : ""}`} key={s.id}>
                <div className="swap-row">
                  <span className="swap-rank">{s.rank}</span>
                  <PlayableArt spotifyUri={s.spotifyUri} artworkUrl={s.artworkUrl} title={s.title} artist={s.artist} songId={null} />
                  <div className="swap-row-body">
                    <div className="track-title">{s.title}</div>
                    <div className="mut" style={{ fontSize: 11.5 }}>{s.artist}</div>
                    <div style={{ fontSize: 11.5, marginTop: 2 }}>
                      added by {s.by.slug ? <Link href={userHref(s.by.slug)}>{s.by.name}</Link> : s.by.name}
                    </div>
                    <SongLinks s={s} />
                  </div>
                  <span className="swap-points">
                    {s.points} pt{s.points === 1 ? "" : "s"}
                  </span>
                </div>
                {s.comments.length > 0 && (
                  <ul className="swap-comments">
                    {s.comments.map((c, i) => (
                      <li key={i}>
                        <span className="swap-comment-name">{c.slug ? <Link href={userHref(c.slug)}>{c.name}</Link> : c.name}</span> {c.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </PlayQueue>
      )}
    </>
  );
}
