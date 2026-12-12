import { cn } from "@/lib/utils";
import { badgeStateFor, type ItemVerificationStatus } from "../badge-state";
import { MATERIAL_EDIT_TEXT } from "../messages";

// "Redigert av deg" next to an edited item's verification badge (Story
// 4.1, FR28, UX-DR16): text-xs muted, UI text (nb). Rendered only for an
// edited item, and not when the badge itself already shows "Redigert før
// sjekken ble ferdig." (pending item, job ended: human decision 2026-11-25,
// the two lines would repeat each other). badge-state.ts is unchanged.

export function EditedByYou({
  status,
  jobEnded,
  editedByUser,
  className,
}: {
  status: ItemVerificationStatus;
  jobEnded: boolean;
  editedByUser: boolean;
  className?: string;
}) {
  if (!editedByUser) return null;
  if (badgeStateFor(status, jobEnded, editedByUser).editedLine) return null;
  return (
    <p lang="nb" className={cn("text-right text-xs text-muted-foreground", className)}>
      {MATERIAL_EDIT_TEXT.editedByYou}
    </p>
  );
}
