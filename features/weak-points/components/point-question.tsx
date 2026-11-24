"use client";

import { UnverifiedReason, VerificationBadge } from "@/features/material";
import type { WeakPointView } from "../queries";

// A Weak Point's Question with its verification badge in the top-right
// corner (Decision 13, UX-DR4, DESIGN.md "Verification badge"), and the
// unverified reason under it. One component for the three places a Weak
// Point is shown (Story 3.4 review patch B5): the list item, the panel and
// the copy pinned next to the source page, so all three follow the same
// rules (badgeStateFor via VerificationBadge; the reason only while
// unverified). The Question is AI text in the Output Language (lang).

export function PointQuestion({
  point,
  text = point.question,
  textId,
}: {
  point: WeakPointView;
  /** The Question text to show (the panel shows the one weak_point_detail returned). */
  text?: string;
  textId?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <p id={textId} className="font-medium" lang={point.lang}>
        {text}
      </p>
      <VerificationBadge
        status={point.verificationStatus}
        jobEnded={point.jobEnded}
        editedByUser={point.editedByUser}
      />
    </div>
  );
}

/** The unverified reason, only while the Question is unverified. */
export function PointReason({ point }: { point: WeakPointView }) {
  if (point.verificationStatus !== "unverified" || !point.unverifiedReason) return null;
  return <UnverifiedReason reason={point.unverifiedReason} lang={point.lang} />;
}
