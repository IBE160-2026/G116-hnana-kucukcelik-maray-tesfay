import { cn } from "@/lib/utils";
import { AlertTriangle } from "lucide-react";

// The reason of an unverified item (UX-DR4, DESIGN.md): under the content,
// at body size (text-sm) in the verification amber with an AlertTriangle in
// front, always visible (never only in a tooltip). The item's card gets the
// 4px amber left border (UNVERIFIED_CARD_BORDER). The reason is written in
// the job's Output Language, so the caller passes that `lang`.

/** The amber left border of an unverified item's card. */
export const UNVERIFIED_CARD_BORDER =
  "border-l-4 border-l-status-unverified-border dark:border-l-status-unverified-border-dark";

/** The card border for an item: amber on the left only when unverified. */
export function itemCardClass(unverified: boolean, className?: string): string {
  return cn("rounded-lg border p-4", unverified && UNVERIFIED_CARD_BORDER, className);
}

export function UnverifiedReason({
  reason,
  lang,
  className,
}: {
  reason: string;
  lang?: string;
  className?: string;
}) {
  return (
    <p
      lang={lang}
      className={cn(
        "flex items-start gap-1.5 text-sm text-status-unverified dark:text-status-unverified-dark",
        className,
      )}
    >
      <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{reason}</span>
    </p>
  );
}
