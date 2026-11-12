// Public surface of features/generation. Other code imports only from here.
// The runner and the admin client stay internal (AD-3).

export { startGeneration } from "./actions";
export { getLatestJob, listSummarySections } from "./queries";
export type { GenerationJob, JobStatus, SummarySectionView } from "./queries";
export { isStaleJob } from "./cap";
export { formState } from "./form-state";
export type { FormState } from "./form-state";
export { GenerationForm } from "./components/generation-form";
export { JobStatusLine } from "./components/job-status";
export { SummaryList } from "./components/summary-list";
