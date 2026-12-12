// A full page load, for "Last siden på nytt" when the Question or the
// attempt is gone (Story 3.2, as in Story 3.1). QuizSession builds its
// state once from its props, so only a fresh load rebuilds the attempt from
// the database (Decision 9). Its own module so the DOM tests can replace it
// (jsdom has no navigation).

export function reloadPage(): void {
  window.location.reload();
}
