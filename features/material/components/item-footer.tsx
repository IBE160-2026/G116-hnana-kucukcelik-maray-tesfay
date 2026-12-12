import type { ReactNode } from "react";

// The bottom row of a material card (Story 4.1 + 4.2): the source chip on
// the left and "Rediger" / "Slett" on the right. The pinned copy in the
// source view passes no actions and gets the chip alone, as before.

export function ItemFooter({ chip, actions }: { chip?: ReactNode; actions?: ReactNode }) {
  if (!actions) return <>{chip}</>;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      {chip}
      <div className="ml-auto flex flex-wrap items-center gap-1">{actions}</div>
    </div>
  );
}
