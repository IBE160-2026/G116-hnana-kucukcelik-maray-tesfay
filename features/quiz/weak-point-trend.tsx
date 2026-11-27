import { cn } from "@/lib/utils";
import { formatWeakPointTrend } from "./history-format";

// The trend line "Svake punkter: X → Y" (Story 5.3, FR25, UX-DR15, spec
// section 5), on the score screen (QuizSession) and in the Course page's
// "Tidligere quizer" section (QuizHistory). The drawn text with its arrow
// is aria-hidden; a screen reader reads "Svake punkter: fra X til Y"
// instead. No hooks and no client-only code, so it renders in both a
// client and a server component. The caller decides whether there is a
// trend (decision 8: none without a previous finished attempt).

export function WeakPointTrend({
  previous,
  current,
  className,
}: {
  /** X: the previous finished attempt's weak_point_count_after. */
  previous: number;
  /** Y: this (or the latest) attempt's weak_point_count_after. */
  current: number;
  className?: string;
}) {
  const text = formatWeakPointTrend(previous, current);
  return (
    <p className={cn("font-medium", className)} data-weak-point-trend="">
      <span aria-hidden="true">{text.visible}</span>
      <span className="sr-only">{text.spoken}</span>
    </p>
  );
}
