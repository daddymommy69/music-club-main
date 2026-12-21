import { describe, expect, it } from "vitest";
import {
  DAY_MS,
  datesInOrder,
  defaultSchedule,
  nextOpensAt,
  parsePromptLines,
  parseSwapLink,
  phaseOf,
  rankByPoints,
  seededShuffle,
} from "./swapRules";

describe("song swap schedule", () => {
  const opens = new Date("2027-01-04T16:00:00Z");
  const r = defaultSchedule(opens);

  it("gives 2.5 weeks to add songs and 1 week to vote", () => {
    expect((r.votingAt.getTime() - opens.getTime()) / DAY_MS).toBe(17.5);
    expect((r.closesAt.getTime() - r.votingAt.getTime()) / DAY_MS).toBe(7);
  });

  it("opens the next round half a week after the reveal (4 weeks apart)", () => {
    expect((nextOpensAt(r.closesAt).getTime() - opens.getTime()) / DAY_MS).toBe(28);
  });

  it("works out the phase from the dates", () => {
    expect(phaseOf(r, new Date(opens.getTime() - 1))).toBe("upcoming");
    expect(phaseOf(r, opens)).toBe("submitting");
    expect(phaseOf(r, r.votingAt)).toBe("voting");
    expect(phaseOf(r, r.closesAt)).toBe("results");
  });

  it("checks dates run forward", () => {
    expect(datesInOrder(r)).toBe(true);
    expect(datesInOrder({ ...r, votingAt: r.closesAt })).toBe(false);
    expect(datesInOrder({ ...r, opensAt: new Date("nope") })).toBe(false);
  });
});

describe("rankByPoints", () => {
  it("shares a spot on ties and skips the next", () => {
    const ranked = rankByPoints([
      { id: "a", points: 2 },
      { id: "b", points: 5 },
      { id: "c", points: 2 },
      { id: "d", points: 0 },
    ]);
    expect(ranked.map((e) => [e.id, e.rank])).toEqual([
      ["b", 1],
      ["a", 2],
      ["c", 2],
      ["d", 4],
    ]);
  });

  it("gives everyone first when nobody voted", () => {
    expect(rankByPoints([{ points: 0 }, { points: 0 }]).map((e) => e.rank)).toEqual([1, 1]);
  });
});

describe("seededShuffle", () => {
  it("is the same for a seed and keeps every item", () => {
    const items = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(seededShuffle(items, 42)).toEqual(seededShuffle(items, 42));
    expect(seededShuffle(items, 42).slice().sort((a, b) => a - b)).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
});

describe("parseSwapLink", () => {
  it("reads a Spotify track id", () => {
    expect(parseSwapLink("https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT?si=x")).toEqual({
      kind: "spotify",
      trackId: "4cOdK2wGLETKBW3PvgPWqT",
    });
  });
  it("knows Apple Music and YouTube, and refuses junk", () => {
    expect(parseSwapLink("https://music.apple.com/us/song/x/123")).toEqual({ kind: "apple" });
    expect(parseSwapLink("https://youtu.be/abc")).toEqual({ kind: "youtube" });
    expect(parseSwapLink("https://evil-spotify.com/track/4cOdK2wGLETKBW3PvgPWqT")).toEqual({ kind: "other" });
    expect(parseSwapLink("javascript:alert(1)")).toBeNull();
    expect(parseSwapLink("not a link")).toBeNull();
  });
});

describe("parsePromptLines", () => {
  it("takes the prompt page's copied list", () => {
    expect(parsePromptLines("- driving at night\n- One-word title\n\n- driving at night\n2. under 2 minutes")).toEqual([
      "driving at night",
      "One-word title",
      "under 2 minutes",
    ]);
  });
});
