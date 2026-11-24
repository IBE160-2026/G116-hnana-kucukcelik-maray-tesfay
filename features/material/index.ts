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
// Story 2.6: the source chip and the source view (FR18, UX-DR5–UX-DR7).
export { ItemSourceChip, SourceChip } from "./components/source-chip";
export { SourceViewProvider } from "./components/source-view";
export { sourceDocumentOf } from "./source-document";
export type { SourceDocument } from "./source-document";
// Story 3.4: the Weak Point list closes a group's view before its panel opens.
export { useSourceView } from "./source-view-context";
export type { CloseSourceOptions, SourceViewControls } from "./source-view-context";
