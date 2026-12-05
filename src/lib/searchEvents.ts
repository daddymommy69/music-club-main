/** Fired on window to open the header search from anywhere on the page
 * (desktop: focuses the bar; phone: opens full-screen search). */
export const OPEN_SEARCH_EVENT = "mc:open-search";

export function openHeaderSearch() {
  window.dispatchEvent(new Event(OPEN_SEARCH_EVENT));
}
