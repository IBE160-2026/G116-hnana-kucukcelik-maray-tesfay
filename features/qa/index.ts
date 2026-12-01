// Public surface of features/qa (Document Q&A, Story 6.1 + 6.2, spec 6).
// Other code imports only from here.

export { askDocument } from "./ask-action";
export type { AskResult, QaHistoryTurn, QaShownAnswer } from "./answer";
export { DAILY_QA_CAP } from "./cap";
export { QA_TITLE } from "./messages";
export { QaSession } from "./components/qa-session";
export { QaSessionReset } from "./components/qa-session-reset";
