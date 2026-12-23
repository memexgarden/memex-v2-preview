import type { FunctionHandlerOptions } from "../handlers/types";

export const BACKGROUND_WORKER_USER_ID_HEADER = "x-background-worker-user-id";

/**
 * The credential for worker HTTP requests. It is required for HTTP calls to
 * functions with neither `requiresAuth` nor `anonymousAccessAllowed`.
 * Workers can pass the acting user in `BACKGROUND_WORKER_USER_ID_HEADER`.
 * Scheduled jobs can omit the user.
 */
export const backgroundWorkerServiceAuth = {
  envVar: "BACKGROUND_WORKER_SERVICE_TOKEN",
  headerName: "x-background-worker-token",
} satisfies NonNullable<FunctionHandlerOptions["serviceAuth"]>;

/**
 * In-process calls to these functions set `isServiceRequest` on the nested
 * handler dependencies and clone the request URL, method, and headers without
 * the caller's disconnect signal.
 */
export const backgroundWorkerFunctionNames: ReadonlySet<string> = new Set([
  "auto-tag-content",
  "embed-content",
  "enrich-content",
  "facebook-enrich-content",
  "index-content",
  "process-pdf-embeddings",
  "process-twitter-mention",
  "sweep-auto-tagging-backfill",
  "sweep-pdf-embedding-jobs",
  "tiktok-enrich-content",
  "youtube-enrich-content",
]);
