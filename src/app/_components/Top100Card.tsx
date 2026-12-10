import { NavArrowIcon } from "@/app/_components/icons/ArrowIcons";

/**
 * Card linking to Jacob's own year-end Top 100 site (2026-12-10 —
 * founder's own ask: "card on the releases page with the top 10 covers,
 * opens the Top 100"). Reads the small public feed that site serves at
 * /api/top10 (title, count, first 10 songs with cover URLs), cached for
 * an hour. If the feed is down or empty the card simply isn't shown.
 */
const FEED = "https://2026-songs.jacobfogelhut.workers.dev/api/top10";

type Feed = { title: string; url: string; count: number; songs: { t: string; a: string; art: string }[] };

async function getFeed(): Promise<Feed | null> {
  try {
    const res = await fetch(FEED, { next: { revalidate: 3600 }, signal: AbortSignal.timeout(4000) });
    if (!res.ok) return null;
    const d = (await res.json()) as Feed;
    if (!d || !Array.isArray(d.songs) || d.songs.length === 0 || !/^https:\/\//.test(d.url)) return null;
    return d;
  } catch {
    return null;
  }
}

export default async function Top100Card() {
  const feed = await getFeed();
  if (!feed) return null;
  const songs = feed.songs.slice(0, 10);
  return (
    <section className="top100-section">
      <a href={feed.url} target="_blank" rel="noopener" className="top100-card">
        <div className="top100-covers" aria-hidden="true">
          {songs.map((s, i) =>
            /^https:\/\//.test(s.art) ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img key={i} src={s.art} alt="" loading="lazy" />
            ) : (
              <span key={i} className="top100-blank" />
            ),
          )}
        </div>
        <div className="info">
          <div className="title">
            {feed.title} <NavArrowIcon size={11} />
          </div>
          <div className="meta">
            picked by jacob · {feed.count} songs · top 10: {songs.slice(0, 3).map((s) => s.t).join(", ")}…
          </div>
        </div>
      </a>
    </section>
  );
}
