import { describe, expect, it } from "vitest";
import {
  dropLabel,
  formatDropMonth,
  groupArtists,
  includesQuery,
  isSearchableQuery,
  parseDropNumber,
  pickDrops,
  pickPeople,
  type MatchedSongRow,
} from "./siteSearchMatch";

const row = (over: Partial<MatchedSongRow>): MatchedSongRow => ({
  songId: 1,
  title: "Song",
  artist: "Artist",
  artworkUrl: null,
  dropId: 1,
  dropNum: 1,
  ...over,
});

describe("parseDropNumber", () => {
  it.each([
    ["3", 3],
    ["03", 3],
    ["drop 3", 3],
    ["Drop 12", 12],
    ["drop03", 3],
    ["#4", 4],
    ["drop #4", 4],
    ["  drop   7  ", 7],
  ])("reads %j as drop %i", (q, n) => {
    expect(parseDropNumber(q)).toBe(n);
  });

  it.each(["", "0", "drop", "3 feet high", "frank", "drop 3 song", "-1"])("ignores %j", (q) => {
    expect(parseDropNumber(q)).toBeNull();
  });
});

describe("isSearchableQuery", () => {
  it("needs 2+ characters, except a bare drop number", () => {
    expect(isSearchableQuery("a")).toBe(false);
    expect(isSearchableQuery(" ")).toBe(false);
    expect(isSearchableQuery("ab")).toBe(true);
    expect(isSearchableQuery("3")).toBe(true);
    expect(isSearchableQuery("0")).toBe(false);
  });
});

describe("includesQuery", () => {
  it("is case-insensitive and trims the query", () => {
    expect(includesQuery("Frank Ocean", "  FRANK ")).toBe(true);
    expect(includesQuery("Frank Ocean", "ocean")).toBe(true);
    expect(includesQuery("Frank Ocean", "blonde")).toBe(false);
    expect(includesQuery(null, "x")).toBe(false);
    expect(includesQuery("abc", "   ")).toBe(false);
  });
});

describe("groupArtists", () => {
  const rows = [
    row({ songId: 1, title: "Pink + White", artist: "Frank Ocean", dropId: 3, artworkUrl: "a.jpg" }),
    row({ songId: 2, title: "Ivy", artist: "frank ocean ", dropId: 1 }),
    row({ songId: 3, title: "Frankly", artist: "Someone Else", dropId: 2 }),
    row({ songId: 4, title: "X", artist: "The Franklins", dropId: 2 }),
  ];

  it("groups by normalized artist and counts songs and drops", () => {
    const out = groupArtists(rows, "frank");
    expect(out[0]).toMatchObject({ displayName: "Frank Ocean", normalizedName: "frank ocean", songCount: 2, dropCount: 2, artworkUrl: "a.jpg" });
  });

  it("skips songs that matched on title only", () => {
    const names = groupArtists(rows, "frank", 10).map((a) => a.displayName);
    expect(names).not.toContain("Someone Else");
  });

  it("puts names starting with the query first, then caps", () => {
    const out = groupArtists(rows, "frank", 10);
    expect(out.map((a) => a.displayName)).toEqual(["Frank Ocean", "The Franklins"]);
    expect(groupArtists(rows, "frank", 1)).toHaveLength(1);
  });
});

describe("pickDrops", () => {
  const published = [
    { id: 10, num: 1, publishedAt: "2026-09-01T00:00:00Z" },
    { id: 11, num: 2, publishedAt: "2026-09-20T00:00:00Z" },
    { id: 12, num: 3, publishedAt: "2026-10-10T00:00:00Z" },
  ];

  it("puts the asked-for drop number first", () => {
    const out = pickDrops(published, [], "drop 2");
    expect(out).toEqual([{ dropId: 11, num: 2, publishedAt: "2026-09-20T00:00:00Z", matchedSongTitle: null }]);
  });

  it("includes drops that contain a matching song, newest first, each once", () => {
    const songs = [
      row({ dropId: 10, title: "Ivy" }),
      row({ dropId: 12, title: "Pink + White" }),
      row({ dropId: 12, title: "Nights" }),
    ];
    const out = pickDrops(published, songs, "frank", 5);
    expect(out.map((d) => d.num)).toEqual([3, 1]);
    expect(out[0].matchedSongTitle).toBe("Pink + White");
  });

  it("doesn't repeat a drop that matched by number and by song", () => {
    const songs = [row({ dropId: 12, title: "3 Rounds" })];
    const out = pickDrops(published, songs, "3", 5);
    expect(out.map((d) => d.num)).toEqual([3]);
    expect(out[0].matchedSongTitle).toBe("3 Rounds");
  });

  it("ignores unpublished/unknown drop numbers and caps", () => {
    expect(pickDrops(published, [], "9")).toEqual([]);
    const songs = published.map((p) => row({ dropId: p.id }));
    expect(pickDrops(published, songs, "song")).toHaveLength(2);
  });
});

describe("pickPeople", () => {
  const people = [
    { name: "Frankie", slug: "frankie", isCurator: true, songCount: 6 },
    { name: "Jacob", slug: "jacob", isCurator: true, songCount: 9 },
    { name: "Sam", slug: "franks-friend", isCurator: false, songCount: 0 },
  ];

  it("matches name or slug and keeps directory order", () => {
    expect(pickPeople(people, "frank", 5).map((p) => p.name)).toEqual(["Frankie", "Sam"]);
    expect(pickPeople(people, "JAC").map((p) => p.name)).toEqual(["Jacob"]);
  });
});

describe("formatting", () => {
  it("formats the drop month in UTC", () => {
    expect(formatDropMonth("2026-10-01T03:00:00Z")).toBe("Oct 2026");
    expect(formatDropMonth(null)).toBeNull();
    expect(formatDropMonth("nope")).toBeNull();
  });

  it("zero-pads drop labels", () => {
    expect(dropLabel(3)).toBe("Drop 03");
    expect(dropLabel(12)).toBe("Drop 12");
  });
});
