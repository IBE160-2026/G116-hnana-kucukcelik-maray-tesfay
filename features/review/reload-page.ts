// A full page load, for "Last siden på nytt" when the card is gone (Story
// 3.1). ReviewSession builds its queue once from its props (useState
// initialiser), so router.refresh() would bring new cards in the RSC payload
// but keep the stale queue; only a fresh load rebuilds the queue from the
// stored marks, as at the start of a session. Its own module so the DOM
// tests can replace it (jsdom has no navigation).

export function reloadPage(): void {
  window.location.reload();
}
