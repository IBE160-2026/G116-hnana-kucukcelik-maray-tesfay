// Public surface of features/documents. Other code imports only from here.

export { registerDocument, deleteDocument } from "./actions";
export { getDocument, getDocumentPageText, listDocuments } from "./queries";
// Story 2.6: the source view's signed URL (user-session client only).
export { createSourceSignedUrl } from "./source-view-actions";
export type { DocumentDetails } from "./queries";
// For deleteCourse (features/courses): the Course's Storage keys are read
// before the Course row is deleted, removed after it, then the cleanup runs.
export {
  storagePathsForCourse,
  removeObjects,
  removeDocumentObjects,
} from "./delete";
export {
  failStaleExtracting,
  removeOrphanObjects,
  runDocumentCleanup,
} from "./cleanup";
export type { DocumentSummary, DocumentStatus } from "./document-input";
export { UPLOAD_LIMITS } from "./limits";
export { DocumentList } from "./components/document-list";
export { UploadArea } from "./components/upload-area";
