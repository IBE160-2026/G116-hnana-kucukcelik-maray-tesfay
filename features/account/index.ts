// Public surface of features/account. Other code imports only from here.

export { acknowledgeProcessingNotice } from "./actions";
export {
  MESSAGE_NOTICE_REQUIRED,
  getNoticeAck,
  requireNoticeAck,
} from "./notice";
export type { NoticeCheck } from "./notice";
// The gated upload area itself lives in features/documents and composes this
// dialog, so the dependency points from documents to account only.
export { NoticeDialog } from "./components/notice-dialog";
