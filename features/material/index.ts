// Public surface of features/material (Story 2.5): the shared display of
// sources and grounding (FR-17–FR-19) used by the material lists. Other
// code imports only from here.

export {
  BADGE_TEXT,
  EDITED_BEFORE_CHECK,
  badgeStateFor,
} from "./badge-state";
export type { BadgeState, BadgeView, ItemVerificationStatus } from "./badge-state";
export { VerificationBadge } from "./components/verification-badge";
export {
  UNVERIFIED_CARD_BORDER,
  UnverifiedReason,
  itemCardClass,
} from "./components/unverified-reason";
