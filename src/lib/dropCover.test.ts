import { describe, it, expect } from "vitest";
import sharp from "sharp";
import { shrinkAndPad, pickCoverArtworkUrls, COVER_MATTE } from "./dropCover";

async function makeSolidImage(width: number, height: number): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: "#336699" } }).jpeg().toBuffer();
}

describe("shrinkAndPad", () => {
  it("shrinks and pads without throwing, and keeps the original canvas size", async () => {
    // Regression test for a real bug (2026-10-25, caught by the
    // founder trying to download Drop 2's cover and getting a 404):
    // chaining .resize() directly onto a sharp().composite() pipeline
    // threw "Image to composite must have same dimensions or smaller"
    // whenever a quadrant actually needed shrinking (every one of
    // Drop 2's full-bleed images did). shrinkAndPad() must return a
    // fully materialized buffer a caller can safely resize afterward.
    const buf = await makeSolidImage(640, 640);
    const out = await shrinkAndPad(buf, 0.8);
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(640);
    expect(meta.height).toBe(640);

    // The further resize a real caller (dropCover.ts's fetchQuadBuffer)
    // always chains next must not throw either.
    const final = await sharp(out).resize(319, 319, { fit: "cover" }).jpeg().toBuffer();
    expect(final.length).toBeGreaterThan(0);
  });

  it("is a no-op for scale >= 1 — never crops into an image", async () => {
    const buf = await makeSolidImage(300, 300);
    const out = await shrinkAndPad(buf, 1);
    expect(out).toBe(buf);
  });

  it("handles a non-square source the same way DropTile's real artwork does", async () => {
    const buf = await makeSolidImage(1200, 630);
    const out = await shrinkAndPad(buf, 0.7);
    const meta = await sharp(out).metadata();
    expect(meta.width).toBe(1200);
    expect(meta.height).toBe(630);
  });

  it("pads with pure white, matching Drops 1–3 (locked 2026-11-28)", async () => {
    // Drop 4's download came out cream (#f8f3e7) because the matte used
    // to track the site's tile CSS. Covers are locked to white now so new
    // drops always match the older ones, whatever the site does.
    expect(COVER_MATTE).toBe("#ffffff");
    const out = await shrinkAndPad(await makeSolidImage(200, 200), 0.8);
    const { data } = await sharp(out).extract({ left: 2, top: 2, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([255, 255, 255]);
  });

  it("rounds the artwork's corners (2026-11-28)", async () => {
    // 200px source at scale 0.8 → 160px art starting at (20,20), radius 8px.
    const out = await shrinkAndPad(await makeSolidImage(200, 200), 0.8);
    const px = async (x: number, y: number) => {
      const { data } = await sharp(out).extract({ left: x, top: y, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
      return [data[0], data[1], data[2]];
    };
    expect(await px(20, 20)).toEqual([255, 255, 255]); // corner cut away → matte
    expect(await px(100, 20)).not.toEqual([255, 255, 255]); // top edge midpoint → art
    expect(await px(100, 100)).not.toEqual([255, 255, 255]); // center → art
  });
});

describe("pickCoverArtworkUrls", () => {
  // Regression test for a real bug (2026-10-31, founder's own report):
  // the cover route and spotifyBuild.ts each used to naively
  // `.slice(0, 4)` a drop's position-ordered songs before reading
  // artworkUrl, so a song with no artwork sitting among the first 4
  // left that quadrant blank — a different, wrong set of quadrants than
  // DropDetail.tsx's hero tile (`.filter(artworkUrl).slice(0, 4)`) and
  // the archive grid show for the exact same drop.

  it("skips a song with no artwork instead of leaving its quadrant blank", () => {
    const urls = ["a", null, "b", "c", "d"];
    expect(pickCoverArtworkUrls(urls)).toEqual(["a", "b", "c", "d"]);
  });

  it("pads out to 4 slots with null when fewer than 4 songs have artwork", () => {
    expect(pickCoverArtworkUrls(["a", null, null])).toEqual(["a", null, null, null]);
    expect(pickCoverArtworkUrls([])).toEqual([null, null, null, null]);
  });

  it("never returns more than 4, even with plenty of artwork to choose from", () => {
    expect(pickCoverArtworkUrls(["a", "b", "c", "d", "e", "f"])).toEqual(["a", "b", "c", "d"]);
  });
});
