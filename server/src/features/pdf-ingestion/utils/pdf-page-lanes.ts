import type {
  PdfPageLane,
  PdfClaimedPageRow,
  PdfLlmUsage,
  PdfPageOutcomes,
} from "../types";
import { getPageJobErrorMessage } from "./pdf-ingestion-errors";
import type { PdfIngestionOperationContext } from "./pdf-ingestion-logic-types";
import {
  calculatePageRetryDelayMs,
  buildPdfPageProcessingPlan,
} from "./pdf-page-scheduling";

export type PdfLaneOptions = {
  lane: PdfPageLane;
  claimPageJobs(input: {
    lane: PdfPageLane;
    limit: number;
  }): Promise<PdfClaimedPageRow[]>;
  processPageJob(row: PdfClaimedPageRow): Promise<PdfLlmUsage>;
  applyPageOutcomes(input: PdfPageOutcomes): Promise<void>;
  pageJobMaxAttempts: number;
};

type PdfPageLanesDeps = Pick<PdfIngestionOperationContext, "logger">;

export function createPageFailureOutcome({
  pageRow,
  error,
  pageJobMaxAttempts,
}: {
  pageRow: PdfClaimedPageRow;
  error: unknown;
  pageJobMaxAttempts: number;
}) {
  const message = getPageJobErrorMessage(error);
  const nextAttempt = Number(pageRow.attempts ?? 0) + 1;
  const maxAttempts = Math.max(
    1,
    Number(pageRow.max_attempts ?? pageJobMaxAttempts),
  );
  const shouldFailPermanently = nextAttempt >= maxAttempts;
  const retryAt = shouldFailPermanently
    ? null
    : new Date(
        Date.now() + calculatePageRetryDelayMs(nextAttempt),
      ).toISOString();

  return {
    ok: false as const,
    pageJobId: pageRow.page_job_id,
    status: shouldFailPermanently ? "failed" : "pending",
    attempts: nextAttempt,
    last_error: message,
    next_retry_at: retryAt,
    finished_at: shouldFailPermanently ? new Date().toISOString() : null,
  };
}

export async function processPageLane(
  deps: PdfPageLanesDeps,
  {
    lane,
    claimPageJobs,
    processPageJob,
    applyPageOutcomes,
    pageJobMaxAttempts,
    onPageCompleted,
    logPrefix,
    getRefillClaimSize,
  }: PdfLaneOptions & {
    getRefillClaimSize: () => number;
    onPageCompleted: (usage: PdfLlmUsage) => void;
    logPrefix: string;
  },
) {
  const claimedQueue: PdfClaimedPageRow[] = [];
  let hasMoreDatabasePages = true;
  let refillPromise: Promise<number> | null = null;
  let claimedCount = 0;
  let completedCount = 0;
  let retriedOrFailedCount = 0;

  const claimIntoQueue = async (limit: number) => {
    if (!limit || limit <= 0) {
      return 0;
    }

    const claimStartedAt = Date.now();
    const claimedPageRows = await claimPageJobs({
      lane,
      limit,
    });
    const claimDurationMs = Date.now() - claimStartedAt;
    claimedQueue.push(...claimedPageRows);
    claimedCount += claimedPageRows.length;

    deps.logger.info("PDF page lane claim", {
      context: logPrefix,
      lane: lane.laneIndex + 1,
      requested: limit,
      claimed: claimedPageRows.length,
      claimMs: claimDurationMs,
    });

    return claimedPageRows.length;
  };

  const refillQueueOnce = async () => {
    if (!lane.refillFromDatabase || !hasMoreDatabasePages) {
      return;
    }

    if (!refillPromise) {
      const refillClaimSize = getRefillClaimSize();
      if (refillClaimSize <= 0) {
        hasMoreDatabasePages = false;
        return;
      }

      refillPromise = claimIntoQueue(refillClaimSize).finally(() => {
        refillPromise = null;
      });
    }

    const claimed = await refillPromise;
    hasMoreDatabasePages = claimed > 0;
  };

  await claimIntoQueue(lane.initialClaimSize);

  const processNextPage = async (pageRow: PdfClaimedPageRow) => {
    let result;
    try {
      const usage = await processPageJob(pageRow);
      result = {
        ok: true as const,
        usage,
        pageJobId: pageRow.page_job_id,
      };
    } catch (error) {
      result = createPageFailureOutcome({
        pageRow,
        error,
        pageJobMaxAttempts,
      });
    }

    if (result.ok) {
      completedCount += 1;
      await applyPageOutcomes({
        completedPageJobIds: [result.pageJobId],
        failedUpdates: [],
      });
      onPageCompleted(result.usage);
      return;
    }

    retriedOrFailedCount += 1;
    await applyPageOutcomes({
      completedPageJobIds: [],
      failedUpdates: [
        {
          page_job_id: result.pageJobId,
          status: result.status,
          attempts: result.attempts,
          last_error: result.last_error,
          next_retry_at: result.next_retry_at,
          finished_at: result.finished_at,
        },
      ],
    });
  };

  const worker = async () => {
    while (true) {
      let pageRow = claimedQueue.shift();
      if (!pageRow && lane.refillFromDatabase && hasMoreDatabasePages) {
        await refillQueueOnce();
        pageRow = claimedQueue.shift();
      }

      if (!pageRow) {
        break;
      }

      await processNextPage(pageRow);
    }
  };

  const workerCount = Math.max(
    1,
    Math.min(lane.activeConcurrency, claimedQueue.length || 1),
  );
  const startedAt = Date.now();
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  deps.logger.info("PDF page lane summary", {
    context: logPrefix,
    lane: lane.laneIndex + 1,
    claimed: claimedCount,
    completed: completedCount,
    retriedOrFailed: retriedOrFailedCount,
    processMs: Date.now() - startedAt,
  });

  return {
    claimedCount,
    completedCount,
    retriedOrFailedCount,
  };
}

export async function processPdfPagesWithLaneScheduler(
  deps: PdfPageLanesDeps,
  {
    totalPages,
    claimPageJobs,
    processPageJob,
    applyPageOutcomes,
    pageJobMaxAttempts,
    onPageCompleted = () => {},
    logPrefix = "[pdf-ingestion-runner]",
  }: {
    totalPages: number;
    claimPageJobs: PdfLaneOptions["claimPageJobs"];
    processPageJob: PdfLaneOptions["processPageJob"];
    applyPageOutcomes: PdfLaneOptions["applyPageOutcomes"];
    pageJobMaxAttempts: number;
    onPageCompleted?: (usage: PdfLlmUsage) => void;
    logPrefix?: string;
  },
) {
  const plan = buildPdfPageProcessingPlan(totalPages);

  deps.logger.info("PDF page scheduler start", {
    context: logPrefix,
    strategy: plan.strategy,
    totalPages: plan.totalPages,
    laneCount: plan.lanes.length,
    laneClaims: plan.lanes.map((lane) => lane.initialClaimSize),
    laneConcurrency: plan.lanes.map((lane) => lane.activeConcurrency),
  });

  let remainingRefillClaimBudget = Math.max(
    0,
    plan.totalPages -
      plan.lanes.reduce((sum, lane) => sum + lane.initialClaimSize, 0),
  );

  const laneResults = await Promise.all(
    plan.lanes.map((lane) =>
      processPageLane(deps, {
        lane,
        claimPageJobs,
        processPageJob,
        applyPageOutcomes,
        pageJobMaxAttempts,
        onPageCompleted,
        logPrefix,
        getRefillClaimSize: () => {
          if (!lane.refillFromDatabase || remainingRefillClaimBudget <= 0) {
            return 0;
          }

          const claimSize = Math.min(
            lane.refillClaimSize,
            remainingRefillClaimBudget,
          );
          remainingRefillClaimBudget -= claimSize;
          return claimSize;
        },
      }),
    ),
  );

  return {
    plan,
    claimedCount: laneResults.reduce(
      (sum, result) => sum + result.claimedCount,
      0,
    ),
    completedCount: laneResults.reduce(
      (sum, result) => sum + result.completedCount,
      0,
    ),
    retriedOrFailedCount: laneResults.reduce(
      (sum, result) => sum + result.retriedOrFailedCount,
      0,
    ),
  };
}
