import type {
  PdfIngestionRunnerConfig,
  PdfIngestionRunPayload,
  PdfIngestionRunResult,
  PdfIngestionRunner,
} from "../types";
import {
  triggerAutoTagContentBestEffort,
  triggerIndexContentBestEffort,
} from "./pdf-content-dispatch";
import { normalizeError } from "./pdf-ingestion-errors";
import type {
  PdfAutoTagContentDispatch,
  PdfIndexContentDispatch,
  PdfIngestionOperationContext,
  PdfInitializeSourceOptions,
} from "./pdf-ingestion-logic-types";
import { processPdfIngestionJob } from "./pdf-job-initialization";
import { processPdfIngestionPageBatch } from "./pdf-page-batch";
import { initializePdfSource } from "./pdf-source-initialization";

type PdfIngestionRunnerDeps = Pick<
  PdfIngestionOperationContext,
  | "storage"
  | "logger"
  | "pdfIngestion"
  | "pdfDocumentRenderer"
  | "safeOutboundRequests"
  | "openRouter"
  | "openRouterHeaders"
  | "sourceFetchTimeoutMs"
  | "sourceStorageBucket"
  | "saveContentEntityDeps"
  | "saveContentEntityFn"
>;

/**
 * Each runner owns its timer, its notification listener and its drain in
 * flight. They live as long as the runner.
 */
export function createPdfIngestionRunner(
  deps: PdfIngestionRunnerDeps,
  { config }: { config: PdfIngestionRunnerConfig },
): PdfIngestionRunner {
  const service = deps.pdfIngestion;
  let fallbackSweepTimer: ReturnType<typeof setInterval> | null = null;
  let stopNotifications: (() => Promise<void>) | null = null;
  let drainInFlight: Promise<PdfIngestionRunResult> | null = null;
  let drainingJobId: string | undefined;
  const runnerLogger = deps.logger;

  const {
    claimBatchSize,
    staleInterval,
    pageStaleInterval,
    pageJobMaxAttempts,
    pageClaimBatchSize,
    notifyChannel,
    listenEnabled,
    fallbackSweepMs,
  } = config;
  const triggerIndexContent: PdfIndexContentDispatch = (input) =>
    triggerIndexContentBestEffort(deps, input);
  const triggerAutoTagContent: PdfAutoTagContentDispatch = (input) =>
    triggerAutoTagContentBestEffort(deps, input);

  const runOnce = async (
    payload?: PdfIngestionRunPayload,
  ): Promise<PdfIngestionRunResult> => {
    const jobId = payload?.jobId?.trim();
    if (jobId) {
      deps.logger.info("[pdf-ingestion-runner] Single run requested", {
        jobId,
      });
      const result = await processPdfIngestionJob(deps, {
        triggerIndexContent,
        triggerAutoTagContent,
        jobId,
        pageJobMaxAttempts,
      });
      const pageResult = await processPdfIngestionPageBatch(deps, {
        triggerIndexContent,
        triggerAutoTagContent,
        pageStaleInterval,
        pageJobMaxAttempts,
        pageClaimBatchSize,
        ingestionJobId: jobId,
      });
      return {
        mode: "single",
        jobId,
        result,
        pageResult,
      };
    }

    const claimedRows = await deps.storage.claimIngestionJobs({
      limit: Math.max(1, claimBatchSize),
      staleAfter: staleInterval,
    });

    deps.logger.info("[pdf-ingestion-runner] Run claim requested", {
      claimed: claimedRows?.length ?? 0,
    });
    const results = [];
    for (const row of claimedRows ?? []) {
      const result = await processPdfIngestionJob(deps, {
        triggerIndexContent,
        triggerAutoTagContent,
        jobId: row.job_id,
        pageJobMaxAttempts,
      });
      results.push({
        jobId: row.job_id,
        result,
      });
    }

    const pageResult = await processPdfIngestionPageBatch(deps, {
      triggerIndexContent,
      triggerAutoTagContent,
      pageStaleInterval,
      pageJobMaxAttempts,
      pageClaimBatchSize,
    });

    return {
      mode: "claim",
      claimed: claimedRows?.length ?? 0,
      results,
      pageResult,
    };
  };

  const drain = async (params: {
    reason: string;
    payload: PdfIngestionRunPayload;
  }): Promise<PdfIngestionRunResult> => {
    const reason = params?.reason || "unknown";
    const payload = params?.payload || {};

    // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- drainInFlight is cleared asynchronously when the in-flight drain settles
    while (drainInFlight) {
      if (reason === "direct" && payload.jobId !== drainingJobId) {
        await Promise.allSettled([drainInFlight]);
        continue;
      }
      deps.logger.info(
        "[pdf-ingestion-runner] Drain skipped because it is already running",
        { reason },
      );
      return drainInFlight;
    }

    const startedAt = Date.now();
    drainingJobId = payload.jobId;
    drainInFlight = (async () => {
      try {
        deps.logger.info("[pdf-ingestion-runner] Drain started", { reason });
        const result = await runOnce(payload);
        deps.logger.info("[pdf-ingestion-runner] Drain succeeded", {
          reason,
          durationMs: Date.now() - startedAt,
        });
        return result;
      } catch (error) {
        const normalizedError = normalizeError(error);
        deps.logger.error("[pdf-ingestion-runner] Drain failed", {
          reason,
          durationMs: Date.now() - startedAt,
          error: normalizedError,
        });
        throw normalizedError;
      } finally {
        drainInFlight = null;
        drainingJobId = undefined;
      }
    })();
    drainInFlight.catch(() => {
      // The same promise is returned to direct callers, but timer/listener
      // drains must never be able to crash the long-lived worker before
      // their caller-level catch is attached.
    });

    return drainInFlight;
  };

  const run = async (
    payload?: PdfIngestionRunPayload,
  ): Promise<PdfIngestionRunResult> => {
    const jobId = payload?.jobId?.trim();
    if (jobId) {
      return drain({
        reason: "direct",
        payload: {
          jobId,
        },
      });
    }

    return drain({
      reason: "direct-claim",
      payload: {},
    });
  };

  const initializeSource = async (
    payload: PdfInitializeSourceOptions["payload"],
  ) =>
    initializePdfSource(deps, {
      triggerIndexContent,
      triggerAutoTagContent,
      payload,
      pageJobMaxAttempts,
    });

  const scheduleDrain = ({
    reason,
    payload,
  }: {
    reason: string;
    payload: PdfIngestionRunPayload;
  }) => {
    void drain({
      reason,
      payload,
    }).catch((error) => {
      deps.logger.error("[pdf-ingestion-runner] Background drain failed", {
        reason,
        error,
      });
    });
  };

  const startFallbackSweep = () => {
    if (!Number.isFinite(fallbackSweepMs) || fallbackSweepMs <= 0) {
      return;
    }
    fallbackSweepTimer = service.startInterval(() => {
      scheduleDrain({
        reason: "fallback-timer",
        payload: {},
      });
    }, fallbackSweepMs);
    deps.logger.info("[pdf-ingestion-runner] Fallback sweep enabled", {
      intervalMs: fallbackSweepMs,
    });
  };

  const startListen = async () => {
    if (!listenEnabled) {
      deps.logger.info(
        "[pdf-ingestion-runner] LISTEN/NOTIFY disabled by environment",
      );
      return;
    }

    try {
      stopNotifications = await service.startNotifications({
        channel: notifyChannel,
        onError: (error) => {
          deps.logger.error("[pdf-ingestion-runner] LISTEN client error", {
            error,
          });
        },
        onEnd: () => {
          deps.logger.warn("[pdf-ingestion-runner] LISTEN client ended");
        },
        onNotification: (payload) => {
          deps.logger.info("[pdf-ingestion-runner] Notification received", {
            channel: notifyChannel,
            payload,
          });
          scheduleDrain({
            reason: "notify",
            payload: payload
              ? {
                  jobId: payload,
                }
              : {},
          });
        },
      });
      deps.logger.info("[pdf-ingestion-runner] LISTEN subscribed", {
        channel: notifyChannel,
      });
    } catch (error) {
      deps.logger.error(
        "[pdf-ingestion-runner] Failed to start LISTEN/NOTIFY; falling back to timer-only sweeps",
        { error },
      );
      if (stopNotifications) {
        try {
          await stopNotifications();
        } catch {
          // Ignore cleanup failure here.
        }
        stopNotifications = null;
      }
    }
  };

  return {
    async start() {
      startFallbackSweep();
      await startListen();
      scheduleDrain({
        reason: "startup",
        payload: {},
      });
    },
    async stop() {
      if (fallbackSweepTimer) {
        service.stopInterval(fallbackSweepTimer);
        fallbackSweepTimer = null;
      }
      if (stopNotifications) {
        try {
          await stopNotifications();
        } catch (error) {
          runnerLogger.error(
            "[pdf-ingestion-runner] Failed to close LISTEN client",
            { error },
          );
        }
        stopNotifications = null;
      }
    },
    run,
    initializeSource,
  };
}
