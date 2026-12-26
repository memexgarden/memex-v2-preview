import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import type { BackendDatabaseClient } from "../../../core/database/database";
import { captureBackendSentryException } from "../../../core/errors/process-error-handler";
import { createBackendServices } from "../../../core/live/backend-services";
import {
  MediaTranscriptionLogic,
  type MediaTranscriptionCall,
  type MediaTranscriptionResult,
} from "../../../media-transcription/logic/media-transcription-logic";
import { MediaTranscriptionStorage } from "../../../media-transcription/storage/media-transcription-storage";
import {
  getWorkerPayload,
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";
import { createRunnerLogger } from "../../utils/runner-logger";
import {
  createWorkerDatabaseClient,
  createWorkerFunctionDeps,
  getRequiredEnv,
} from "../dependencies";
import { createDirectWork } from "../../../core/utils/direct-work";

const RUNNER_NAME = "media-transcription";
const DEFAULT_CONCURRENCY = 2;

type MediaTranscriptionWork = Pick<
  MediaTranscriptionLogic,
  "endOldRequests" | "listUnfinishedRequests" | "processRequests"
>;

function createWorkerLogic(db: BackendDatabaseClient): MediaTranscriptionLogic {
  const apiUrl = getRequiredEnv("MEMEX_API_URL").replace(/\/+$/g, "");
  return new MediaTranscriptionLogic({
    storage: new MediaTranscriptionStorage({ db }),
    createFunctionDeps: (userId) =>
      createWorkerFunctionDeps({
        db,
        userId,
        services: createBackendServices({ db }),
        requestUrl: `${apiUrl}/background-workers/${RUNNER_NAME}`,
      }),
  });
}

function parseRunPayload(payload: unknown) {
  const { contentEntityId, requestIds, retryFailed } =
    getWorkerPayload(payload);
  const ids = Array.isArray(requestIds)
    ? requestIds.filter(
        (id): id is string => typeof id === "string" && id !== "",
      )
    : [];
  if (
    typeof contentEntityId !== "string" ||
    contentEntityId === "" ||
    ids.length === 0
  ) {
    throw new Error("Media transcription needs contentEntityId and requestIds");
  }
  return { contentEntityId, ids, retryFailed: retryFailed === true };
}

export function createMediaTranscriptionRunner({
  activity,
  consoleLike,
  createLogic = () => createWorkerLogic(createWorkerDatabaseClient()),
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "log" | "warn" | "error">;
  createLogic?: () => MediaTranscriptionWork;
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const logic = createLogic();
  // Calls for one entity share a run, so each run takes all calls made before it.
  const waitingCalls = new Map<string, Map<string, MediaTranscriptionCall>>();
  const stopping = new AbortController();

  const work = createDirectWork<string, MediaTranscriptionResult>({
    runnerName: RUNNER_NAME,
    concurrency: parsePositiveInteger(
      process.env.MEDIA_TRANSCRIPTION_CONCURRENCY,
      DEFAULT_CONCURRENCY,
    ),
    keyOf: (entityKey) => entityKey,
    run: (entityKey) => {
      const calls = [...(waitingCalls.get(entityKey)?.values() ?? [])];
      waitingCalls.delete(entityKey);
      return logic.processRequests(calls);
    },
    activity,
  });

  function submit(entityKey: string, calls: MediaTranscriptionCall[]) {
    const waiting = waitingCalls.get(entityKey) ?? new Map();
    waitingCalls.set(entityKey, waiting);
    for (const call of calls) {
      const earlier = waiting.get(call.requestId);
      waiting.set(call.requestId, {
        requestId: call.requestId,
        recovery: call.recovery && (earlier?.recovery ?? true),
        retryFailed: call.retryFailed || (earlier?.retryFailed ?? false),
      });
    }
    return work.submit(entityKey);
  }

  async function reportRecoveryFailure(error: unknown): Promise<void> {
    if (stopping.signal.aborted) return;
    logger.error("[media-transcription-runner] recovery failed", { error });
    await captureBackendSentryException(error, {
      context: "media-transcription:recovery",
    });
  }

  async function resumeUnfinishedRequests(): Promise<void> {
    const requests = await runBoundaryEffect(logic.listUnfinishedRequests());
    const byEntity = Map.groupBy(
      requests,
      (request) => request.content_entity_id ?? request.id,
    );
    for (const [entityKey, entityRequests] of byEntity) {
      void submit(
        entityKey,
        entityRequests.map(({ id }) => ({
          requestId: id,
          recovery: true,
          retryFailed: false,
        })),
      ).catch(reportRecoveryFailure);
    }
    if (requests.length > 0) {
      logger.info("[media-transcription-runner] resuming requests", {
        requestCount: requests.length,
      });
    }
  }

  return {
    async start() {
      await resumeUnfinishedRequests().catch(reportRecoveryFailure);
      await runBoundaryEffect(logic.endOldRequests(), {
        signal: stopping.signal,
      }).catch(reportRecoveryFailure);
    },
    async stop() {
      stopping.abort();
      await work.stop();
    },
    async run(payload: unknown = {}) {
      const { contentEntityId, ids, retryFailed } = parseRunPayload(payload);
      const result = await submit(
        contentEntityId,
        ids.map((requestId) => ({ requestId, recovery: false, retryFailed })),
      );
      logger.info("[media-transcription-runner] run completed", {
        contentEntityId,
        ...result,
      });
      return result;
    },
  };
}
