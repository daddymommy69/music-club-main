/**
 * Listener Picks switched off (2026-12-04 — see claude/next-build.md).
 * A new curator's Browse add landed as a Listener Pick ("you've already
 * got a pick in for this drop") instead of going on the drop, which had
 * happened with earlier picks too. The founder's call: no Listener Picks
 * for anyone for now. Curators add songs straight to the drop, and
 * regular members just browse and listen.
 *
 * The Listener Pick code is hidden, not deleted ("hide them, keep the
 * code"). Every entry point checks this flag, so setting it back to true
 * brings back the submit boxes, the /drop/[num]/listener-picks page, the
 * Releases links and the listener playlist builder all at once.
 */
export const LISTENER_PICKS_ENABLED = false;

export const LISTENER_PICKS_OFF_MESSAGE =
  "Song picks are curator-only right now — there's nothing to submit here.";
