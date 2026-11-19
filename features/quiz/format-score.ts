// The score line of the quiz's score screen (Story 3.2, UX-DR15): "8,5 av
// 12". Pure. The score is numeric(5,1) (half points for partly correct
// answers from Story 3.3); a whole score has no decimals ("8 av 12"), a
// half one a decimal comma. Written by hand, not toLocaleString, so the
// output does not depend on the runtime's locale data.

export function formatScore(score: number, total: number): string {
  const rounded = Math.round(score * 10) / 10;
  const text = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(1).replace(".", ",");
  return `${text} av ${total}`;
}
