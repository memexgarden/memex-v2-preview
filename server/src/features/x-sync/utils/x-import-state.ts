import {
  X_SYNC_IMPORT_FEEDS,
  type XSyncImportFeed,
  type XSyncImportFeedState,
  type XSyncImportState,
} from "@app/common/features/x-sync/types";

function isUnfinishedImport(state?: XSyncImportFeedState): boolean {
  return state?.status === "queued" || state?.status === "running";
}

export function findUnfinishedImportFeed(
  importState: XSyncImportState | null,
): XSyncImportFeed | undefined {
  return X_SYNC_IMPORT_FEEDS.find((feed) =>
    isUnfinishedImport(importState?.[feed]),
  );
}

export function failUnfinishedImports(
  importState: XSyncImportState,
  errorMessage: string,
): XSyncImportState {
  const failed = { ...importState };
  for (const feed of X_SYNC_IMPORT_FEEDS) {
    const state = importState[feed];
    if (state && isUnfinishedImport(state)) {
      failed[feed] = failImport(state, errorMessage);
    }
  }
  return failed;
}

export function failImport(
  { paginationToken, processedCount }: XSyncImportFeedState,
  errorMessage: string,
): XSyncImportFeedState {
  return {
    status: "failed",
    paginationToken,
    processedCount,
    errorMessage: errorMessage.slice(0, 500),
  };
}

/** Queues feeds. A failed feed goes on from its last saved page. */
export function queueImports(
  importState: XSyncImportState,
  feeds: XSyncImportFeed[],
): XSyncImportState {
  const queued = { ...importState };
  for (const feed of feeds) {
    const state = importState[feed];
    if (isUnfinishedImport(state)) {
      continue;
    }
    queued[feed] =
      state?.status === "failed" && state.paginationToken
        ? {
            status: "queued",
            paginationToken: state.paginationToken,
            processedCount: state.processedCount,
          }
        : { status: "queued", processedCount: 0 };
  }
  return queued;
}
