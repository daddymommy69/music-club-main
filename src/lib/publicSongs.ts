import { eq } from "drizzle-orm";
import { songs } from "@/db/schema";
import { LISTENER_PICKS_ENABLED } from "./features";

/**
 * Which songs the public site counts and shows outside a drop page
 * (2026-12-06 QA sweep). While Listener Picks are switched off (see
 * features.ts), the listener picks already in the DB stay hidden on the
 * drop pages, so home tile counts, covers, search, artist pages, Browse
 * and profiles must skip them too, or they point at songs nobody can
 * find. Returns undefined when Listener Picks are on, which drizzle's
 * and() simply ignores.
 */
export function publicSongFilter() {
  return LISTENER_PICKS_ENABLED ? undefined : eq(songs.pickType, "curator");
}
