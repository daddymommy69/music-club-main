"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import AddToDropButton from "./AddToDropButton";
import FallbackImg from "./FallbackImg";
import RoleName from "./RoleName";
import { isSearchableQuery } from "@/lib/siteSearchMatch";
import { OPEN_SEARCH_EVENT } from "@/lib/searchEvents";
import type { SearchArtist, SearchDrop, SearchPerson, SearchSong, SearchSpotifyTrack } from "@/lib/siteSearch";

/**
 * Site-wide header search (2026-12-04 — claude/search-spec.md, mockup
 * on the Design canvas "Music Club site-wide search").
 *
 * Desktop: a 44px bar under the tabs with a dropdown of grouped
 * results as you type. Phone (<640px): the same full-width bar under
 * the tabs, which opens search over the whole page, with Cancel
 * (2026-12-05: moved under the tabs, phone icon → full bar).
 *
 * Results come from /api/search, as two parallel requests (site, then
 * Spotify) so site results never wait on Spotify. `/` or Cmd/Ctrl+K
 * focuses search; ↑/↓ move, Enter opens, Esc closes. Combobox pattern:
 * focus stays in the input, aria-activedescendant tracks the option.
 *
 * Curators get Add on site songs and Spotify results (only when a drop
 * is open; the API's canAdd decides). Listener Picks are off, so nobody
 * else gets an Add.
 */

const DEBOUNCE_MS = 220;
const PHONE_QUERY = "(max-width: 639px)";

type SiteResults = { songs: SearchSong[]; artists: SearchArtist[]; people: SearchPerson[]; drops: SearchDrop[] };

type Option = { id: string; href: string; external: boolean };

function browseHref(q: string): string {
  return `/browse?q=${encodeURIComponent(q)}`;
}

function isTypingTarget(el: Element | null): boolean {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (el as HTMLElement).isContentEditable;
}

function SearchIcon({ size = 16 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <line x1="16.5" y1="16.5" x2="21" y2="21" />
    </svg>
  );
}

function Art({ src, round }: { src: string | null; round?: boolean }) {
  const cls = round ? "hs-art hs-art-round" : "hs-art";
  if (!src) return <div className={`${cls} hs-art-ph`} aria-hidden="true" />;
  return <FallbackImg src={src} className={cls} fallbackClassName={`${cls} hs-art-ph`} />;
}

export default function HeaderSearch({ initialQuery = "" }: { initialQuery?: string }) {
  const router = useRouter();
  const baseId = useId();
  const listboxId = `${baseId}-listbox`;
  const optionId = (key: string) => `${baseId}-opt-${key}`;

  const desktopInputRef = useRef<HTMLInputElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  const [query, setQuery] = useState(initialQuery);
  const [open, setOpen] = useState(false);
  const [phoneOpen, setPhoneOpen] = useState(false);
  const [site, setSite] = useState<SiteResults | null>(null);
  const [spotify, setSpotify] = useState<SearchSpotifyTrack[] | null>(null);
  const [canAdd, setCanAdd] = useState(false);
  const [resultsFor, setResultsFor] = useState("");
  const [active, setActive] = useState(-1);

  const trimmed = query.trim();
  const hasQuery = isSearchableQuery(trimmed);
  const siteReady = site !== null && resultsFor === trimmed;

  function resetResults() {
    abortRef.current?.abort();
    setSite(null);
    setSpotify(null);
    setResultsFor("");
    setActive(-1);
  }

  function runSearch(q: string) {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++requestSeq.current;
    const url = (scope: string) => `/api/search?q=${encodeURIComponent(q)}&scope=${scope}`;

    fetch(url("site"), { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (seq !== requestSeq.current) return;
        setSite({ songs: data.songs ?? [], artists: data.artists ?? [], people: data.people ?? [], drops: data.drops ?? [] });
        setCanAdd(!!data.canAdd);
        setResultsFor(q);
        setActive(-1);
      })
      .catch(() => {
        if (seq !== requestSeq.current || controller.signal.aborted) return;
        setSite({ songs: [], artists: [], people: [], drops: [] });
        setResultsFor(q);
      });

    // Spotify is best-effort: if it fails or isn't connected, the group
    // just doesn't show. No error state.
    fetch(url("spotify"), { signal: controller.signal })
      .then((r) => r.json())
      .then((data) => {
        if (seq !== requestSeq.current) return;
        setSpotify(Array.isArray(data.spotify) ? data.spotify : null);
      })
      .catch(() => {
        if (seq === requestSeq.current) setSpotify(null);
      });
  }

  function handleChange(value: string) {
    setQuery(value);
    setOpen(true);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = value.trim();
    if (!isSearchableQuery(q)) {
      requestSeq.current++;
      resetResults();
      return;
    }
    setSpotify(null);
    debounceRef.current = setTimeout(() => runSearch(q), DEBOUNCE_MS);
  }

  function clearQuery() {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    requestSeq.current++;
    setQuery("");
    resetResults();
  }

  function closeAll() {
    setOpen(false);
    setPhoneOpen(false);
    setActive(-1);
    document.body.style.overflow = "";
  }

  function finishNavigation() {
    closeAll();
    clearQuery();
    desktopInputRef.current?.blur();
  }

  // A pre-filled query (Browse's ?q=) has no results loaded yet; fetch
  // them the first time search is opened.
  function ensureResults() {
    if (hasQuery && resultsFor !== trimmed && site === null) runSearch(trimmed);
  }

  function openPhone() {
    setPhoneOpen(true);
    setOpen(true);
    ensureResults();
    document.body.style.overflow = "hidden";
  }

  function focusSearch() {
    if (window.matchMedia(PHONE_QUERY).matches) {
      openPhone();
    } else {
      desktopInputRef.current?.focus();
      desktopInputRef.current?.select();
      setOpen(true);
      ensureResults();
    }
  }

  // Keyboard shortcut: "/" or Cmd/Ctrl+K focuses search. Ignored while
  // typing in another field, or while a dialog (the drop popup) is open.
  // focusSearch is read through a ref so the listener is added once.
  const focusSearchRef = useRef(focusSearch);
  useEffect(() => {
    focusSearchRef.current = focusSearch;
  });
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const isSlash = e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey;
      const isCmdK = (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k";
      if (!isSlash && !isCmdK) return;
      if (isTypingTarget(document.activeElement)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      focusSearchRef.current();
    }
    // Other parts of the page can open search too (the curator page's
    // "Add songs from the search bar up top" line) by firing this event.
    function onOpenRequest() {
      focusSearchRef.current();
    }
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener(OPEN_SEARCH_EVENT, onOpenRequest);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(OPEN_SEARCH_EVENT, onOpenRequest);
    };
  }, []);

  // Close the desktop dropdown on an outside click.
  useEffect(() => {
    function onPointerDown(e: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, []);

  // Unmount cleanup.
  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      abortRef.current?.abort();
      document.body.style.overflow = "";
    };
  }, []);

  // ---- flattened option list, in render order, for ↑/↓ and Enter ----
  const options: Option[] = [];
  if (siteReady && site) {
    site.songs.forEach((s) => options.push({ id: optionId(`song-${s.songId}`), href: s.href, external: false }));
    site.artists.forEach((a) => options.push({ id: optionId(`artist-${a.href}`), href: a.href, external: false }));
    site.people.forEach((p) => options.push({ id: optionId(`person-${p.slug}`), href: p.href, external: false }));
    site.drops.forEach((d) => options.push({ id: optionId(`drop-${d.num}`), href: d.href, external: false }));
  }
  const spotifyShown = siteReady && spotify && spotify.length > 0 ? spotify : [];
  spotifyShown.forEach((t) =>
    options.push({ id: optionId(`spotify-${t.id}`), href: t.externalUrl ?? "", external: true })
  );
  if (hasQuery) options.push({ id: optionId("browse"), href: browseHref(trimmed), external: false });
  const indexOf = (id: string) => options.findIndex((o) => o.id === id);

  function openOption(opt: Option) {
    if (!opt.href) return;
    if (opt.external) {
      window.open(opt.href, "_blank", "noopener,noreferrer");
      return;
    }
    finishNavigation();
    router.push(opt.href);
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      if (options.length) setActive((i) => (i + 1) % options.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (options.length) setActive((i) => (i <= 0 ? options.length - 1 : i - 1));
    } else if (e.key === "Enter") {
      if (!hasQuery) return;
      e.preventDefault();
      const opt = active >= 0 ? options[active] : null;
      openOption(opt ?? { id: "browse", href: browseHref(trimmed), external: false });
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (phoneOpen) {
        closeAll();
      } else if (open && hasQuery) {
        setOpen(false);
        setActive(-1);
      } else {
        e.currentTarget.blur();
      }
    }
  }

  const activeId = active >= 0 && options[active] ? options[active].id : undefined;
  const showResults = open && hasQuery;

  // ---- rendering helpers ----
  // Plain render helpers (not components) so rows aren't remounted on
  // every keystroke.
  function optionRow(key: string | number, id: string, children: ReactNode, action?: ReactNode) {
    const idx = indexOf(id);
    return (
      <div
        key={key}
        id={id}
        role="option"
        aria-selected={idx === active}
        className={`hs-row${idx === active ? " hs-row-active" : ""}`}
        onMouseEnter={() => setActive(idx)}
      >
        {children}
        {action}
      </div>
    );
  }

  function groupLabel(children: ReactNode, spotifyDot?: boolean) {
    return (
      <div className="hs-group-label" role="presentation">
        {spotifyDot && <span className="hs-spotify-dot" aria-hidden="true" />}
        {children}
      </div>
    );
  }

  function addAction(inDrop: boolean, button: ReactNode) {
    if (!canAdd) return null;
    if (inDrop) return <span className="hs-in-drop">In this drop</span>;
    return <div className="hs-action">{button}</div>;
  }

  const siteEmpty =
    siteReady && site && !site.songs.length && !site.artists.length && !site.people.length && !site.drops.length;

  const results = (
    <div id={listboxId} role="listbox" aria-label="Search results" className="hs-list">
      {!siteReady && <p className="hs-status">Searching…</p>}

      {siteReady && site && site.songs.length > 0 && (
        <div role="group" aria-label="Songs on the site">
          {groupLabel("Songs on the site")}
          {site.songs.map((s) => (
            optionRow(
              s.songId,
              optionId(`song-${s.songId}`),
              <Link href={s.href} className="hs-link" tabIndex={-1} onClick={finishNavigation}>
                <Art src={s.artworkUrl} />
                <span className="hs-text">
                  <span className="hs-title">{s.title}</span>
                  <span className="hs-sub">
                    {s.artist} · drop {String(s.dropNum).padStart(2, "0")}
                    {s.likeCount > 0 ? ` · ♥ ${s.likeCount}` : ""}
                  </span>
                </span>
              </Link>,
              addAction(s.inDrop, <AddToDropButton songId={s.songId} />)
            )
          ))}
        </div>
      )}

      {siteReady && site && site.artists.length > 0 && (
        <div role="group" aria-label="Artists">
          {groupLabel("Artists")}
          {site.artists.map((a) => (
            optionRow(a.href, optionId(`artist-${a.href}`),
              <Link href={a.href} className="hs-link" tabIndex={-1} onClick={finishNavigation}>
                <Art src={a.artworkUrl} round />
                <span className="hs-text">
                  <span className="hs-title">{a.name}</span>
                  <span className="hs-sub">
                    {a.songCount} song{a.songCount === 1 ? "" : "s"} across {a.dropCount} drop
                    {a.dropCount === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="hs-arrow" aria-hidden="true">→</span>
              </Link>
            )
          ))}
        </div>
      )}

      {siteReady && site && site.people.length > 0 && (
        <div role="group" aria-label="People">
          {groupLabel("People")}
          {site.people.map((p) => (
            optionRow(p.slug, optionId(`person-${p.slug}`),
              <Link href={p.href} className="hs-link" tabIndex={-1} onClick={finishNavigation}>
                <span className="hs-art hs-art-round hs-initial" aria-hidden="true">
                  {p.name.trim().charAt(0).toUpperCase() || "?"}
                </span>
                <span className="hs-text">
                  <span className="hs-title">
                    <RoleName name={p.name} isCurator={p.isCurator} />
                  </span>
                  <span className="hs-sub">
                    {p.isCurator ? "curator · " : ""}
                    {p.songCount} song{p.songCount === 1 ? "" : "s"}
                  </span>
                </span>
                <span className="hs-arrow" aria-hidden="true">→</span>
              </Link>
            )
          ))}
        </div>
      )}

      {siteReady && site && site.drops.length > 0 && (
        <div role="group" aria-label="Drops">
          {groupLabel("Drops")}
          {site.drops.map((d) => (
            optionRow(d.num, optionId(`drop-${d.num}`),
              <Link href={d.href} className="hs-link" tabIndex={-1} onClick={finishNavigation}>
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
                <span className="hs-text">
                  <span className="hs-title">{d.label}</span>
                  <span className="hs-sub">{d.detail}</span>
                </span>
                <span className="hs-arrow" aria-hidden="true">→</span>
              </Link>
            )
          ))}
        </div>
      )}

      {siteEmpty && <p className="hs-status">Nothing on the site for &ldquo;{trimmed}&rdquo;</p>}

      {spotifyShown.length > 0 && (
        <div role="group" aria-label="From Spotify">
          {groupLabel("From Spotify", true)}
          {spotifyShown.map((t) => (
            optionRow(
              t.id,
              optionId(`spotify-${t.id}`),
              <a
                href={t.externalUrl ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
                className="hs-link"
                tabIndex={-1}
              >
                <Art src={t.artworkUrl} />
                <span className="hs-text">
                  <span className="hs-title">{t.title}</span>
                  <span className="hs-sub">
                    {t.artist}
                    {t.album ? ` · ${t.album}` : ""}
                  </span>
                </span>
                <span className="sr-only"> (opens Spotify in a new tab)</span>
              </a>,
              addAction(
                t.inDrop,
                <AddToDropButton
                  spotify={{
                    id: t.id,
                    title: t.title,
                    artist: t.artist,
                    artworkUrl: t.artworkUrl,
                    externalUrl: t.externalUrl,
                  }}
                />
              )
            )
          ))}
        </div>
      )}

      <div className="hs-footer">
        <div
          id={optionId("browse")}
          role="option"
          aria-selected={indexOf(optionId("browse")) === active}
          className={indexOf(optionId("browse")) === active ? "hs-browse-opt hs-row-active" : "hs-browse-opt"}
        >
          <Link href={browseHref(trimmed)} className="hs-browse-link" tabIndex={-1} onClick={finishNavigation}>
            See all results for &ldquo;{trimmed}&rdquo; on Browse →
          </Link>
        </div>
        <span className="hs-hint" aria-hidden="true">
          ↑↓ move · enter open · esc close
        </span>
      </div>
    </div>
  );

  const comboboxProps = {
    type: "text" as const,
    role: "combobox",
    "aria-expanded": showResults,
    "aria-controls": listboxId,
    "aria-autocomplete": "list" as const,
    "aria-activedescendant": showResults ? activeId : undefined,
    autoComplete: "off",
    autoCorrect: "off",
    spellCheck: false,
    value: query,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => handleChange(e.target.value),
    onKeyDown: handleKeyDown,
  };

  return (
    <div ref={rootRef} className="hs">
      {/* Desktop bar + dropdown */}
      <div className="hs-desktop">
        <label htmlFor={`${baseId}-input`} className="sr-only">
          Search the site and Spotify
        </label>
        <div className="hs-bar">
          <span className="hs-bar-icon">
            <SearchIcon />
          </span>
          <input
            {...comboboxProps}
            id={`${baseId}-input`}
            ref={desktopInputRef}
            className="hs-input"
            placeholder="Search songs, artists, people, drops…"
            onFocus={() => {
              setOpen(true);
              ensureResults();
            }}
          />
          {query ? (
            <button
              type="button"
              className="hs-clear"
              aria-label="Clear search"
              onClick={() => {
                clearQuery();
                desktopInputRef.current?.focus();
              }}
            >
              ×
            </button>
          ) : (
            <kbd className="hs-kbd" aria-hidden="true">
              /
            </kbd>
          )}
        </div>
        {showResults && !phoneOpen && <div className="hs-dropdown">{results}</div>}
      </div>

      {/* Phone: full-width bar under the tabs → full-screen search */}
      <button type="button" className="hs-bar hs-trigger" aria-label="Open search" onClick={openPhone}>
        <span className="hs-bar-icon">
          <SearchIcon />
        </span>
        <span className={query ? "hs-trigger-text hs-trigger-filled" : "hs-trigger-text"}>
          {query || "Search songs, artists, people, drops…"}
        </span>
      </button>

      {phoneOpen && (
        <div className="hs-sheet" role="dialog" aria-label="Search">
          <div className="hs-sheet-head">
            <label htmlFor={`${baseId}-phone-input`} className="sr-only">
              Search the site and Spotify
            </label>
            <div className="hs-bar hs-bar-phone">
              <span className="hs-bar-icon">
                <SearchIcon />
              </span>
              <input
                {...comboboxProps}
                id={`${baseId}-phone-input`}
                ref={phoneInputRef}
                className="hs-input hs-input-phone"
                placeholder="Search…"
                autoFocus
              />
            </div>
            <button type="button" className="hs-cancel" onClick={closeAll}>
              Cancel
            </button>
          </div>
          <div className="hs-sheet-body">{hasQuery && results}</div>
        </div>
      )}
    </div>
  );
}
