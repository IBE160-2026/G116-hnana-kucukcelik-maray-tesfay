// Public surface of features/weak-points (Story 3.4, FR26, AD-9): the
// Course's Weak Points from the weak_points view, grouped by Document, and
// the read-only panel with the latest answer (weak_point_detail). The only
// code that reads weak_points and calls weak_point_detail. Other code
// imports only from here.

export { listWeakPoints } from "./queries";
export type { WeakPointGroup, WeakPointView, WeakPointsData } from "./queries";
export { getWeakPointDetail } from "./detail-action";
export type { WeakPointDetail, WeakPointDetailResult } from "./detail-action";
export { EMPTY_WEAK_POINTS, weakPointsHeading } from "./messages";
export { WeakPointsList } from "./components/weak-points-list";
// Review patch (2026-11-24, B3): the Course page's frame, which hides the
// rest of the page while a Weak Point group's desktop source view is open.
export { CoursePageFrame, HideWhileSourceView } from "./components/course-page-frame";
