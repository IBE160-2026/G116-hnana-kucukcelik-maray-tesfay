import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { AlertTriangle, CheckCircle2, CircleDashed, Clock } from "lucide-react";
import {
  BADGE_TEXT,
  EDITED_BEFORE_CHECK,
  badgeStateFor,
  type BadgeState,
  type ItemVerificationStatus,
} from "../badge-state";

// The verification badge (UX-DR3, DESIGN.md): icon and text always
// together, never color alone. "Sjekkes" is shadcn secondary with Clock,
// "Ikke sjekket" outline with CircleDashed (plus the muted edited line only
// for an item that was actually edited, decision 6), "Verifisert" the
// verification green with CheckCircle2 (the only place that green is
// used), "Ikke verifisert" amber (never destructive red) with AlertTriangle.
// UI text, so always lang="nb". Never blocks reading or practicing.

/** The icon of each badge state (exported for tests). */
export const BADGE_ICONS = {
  checking: Clock,
  not_checked: CircleDashed,
  verified: CheckCircle2,
  unverified: AlertTriangle,
} as const satisfies Record<BadgeState, unknown>;

/** The shadcn Badge variant of each state; never destructive. */
export const BADGE_VARIANTS: Record<BadgeState, "secondary" | "outline"> = {
  checking: "secondary",
  not_checked: "outline",
  verified: "outline",
  unverified: "outline",
};

/** The colour classes of each state; the verification green only on verified. */
export const BADGE_COLORS: Record<BadgeState, string> = {
  checking: "",
  not_checked: "",
  verified:
    "border-transparent bg-status-verified-bg text-status-verified dark:bg-status-verified-bg-dark dark:text-status-verified-dark",
  unverified:
    "border-transparent bg-status-unverified-bg text-status-unverified dark:bg-status-unverified-bg-dark dark:text-status-unverified-dark",
};

export function VerificationBadge({
  status,
  jobEnded,
  editedByUser,
  className,
}: {
  status: ItemVerificationStatus;
  /** The job that wrote the item has ended (completed, failed or stale). */
  jobEnded: boolean;
  editedByUser: boolean;
  className?: string;
}) {
  const { state, editedLine } = badgeStateFor(status, jobEnded, editedByUser);
  const Icon = BADGE_ICONS[state];
  return (
    <div lang="nb" className={cn("flex shrink-0 flex-col items-end gap-1", className)}>
      <Badge variant={BADGE_VARIANTS[state]} className={cn("gap-1 whitespace-nowrap", BADGE_COLORS[state])}>
        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        {BADGE_TEXT[state]}
      </Badge>
      {editedLine && (
        <p className="text-right text-sm text-muted-foreground">{EDITED_BEFORE_CHECK}</p>
      )}
    </div>
  );
}
