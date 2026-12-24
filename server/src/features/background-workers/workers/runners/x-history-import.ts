import { Effect } from "effect";
import { runBoundaryEffect } from "../../../core/utils/boundary-effect";
import { createRunnerLogger } from "../../utils/runner-logger";
import { invokeDirectFunction } from "../../../core/live/direct-invoke";
import { isRegisteredUnaryFunctionName } from "../../../cloud-functions/utils/registry";
import { setupDatabaseDeps } from "../../../core/live/setup-deps";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import type { WorkOwnershipServiceInterface } from "../../../core/services/types";
import type { BackendSentryServiceInterface } from "../../../error-handling/types";
import {
  createWorkerApiUrlGetter,
  pdfSourceStorageBucket,
} from "../dependencies";
import {
  createDirectWork,
  isWorkerStop,
} from "../../../core/utils/direct-work";
import {
  getWorkerPayload,
  type BackgroundWorkerActivityReporter,
} from "../../types";

const RUNNER_NAME = "x-history-import";
// An import that waits for X keeps its place but uses no resources.
const MAX_PARALLEL_USERS = 20;

export function createXSyncWorkerFunctionDeps(
  requestUrl = "http://localhost/background-workers/x-history",
): FunctionHandlerDeps {
  const deps: FunctionHandlerDeps = {
    // The standalone worker must use the real service graph even when the
    // adjacent edge-function environment enables function test services.
    ...setupDatabaseDeps({
      forceProductionServices: true,
      pdfSourceStorageBucket,
    }),
    getApiUrl: createWorkerApiUrlGetter(),
    request: new Request(requestUrl),
    userId: null,
  };
  deps.invokeRegisteredFunction = async (name, input, options = {}) => {
    if (!isRegisteredUnaryFunctionName(name)) {
      throw new Error(
        `Function "${name}" is not registered for direct unary invocation`,
      );
    }
    return invokeDirectFunction(name, input, {
      ...deps,
      userId: options.userId ?? deps.userId,
    });
  };
  return deps;
}

function createImportDependencies() {
  const deps = createXSyncWorkerFunctionDeps();
  return {
    logic: deps.xSyncWorkflow.createLogic(deps),
    sentry: deps.services.backendSentry,
    workOwnership: deps.services.workOwnership,
  };
}

export function createXHistoryImportRunner({
  activity,
  consoleLike,
  createDependencies = createImportDependencies,
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "error">;
  createDependencies?: () => {
    logic: Pick<
      ReturnType<typeof createImportDependencies>["logic"],
      "listUnfinishedImportUserIds" | "runImport"
    >;
    sentry: Pick<BackendSentryServiceInterface, "captureException">;
    workOwnership: WorkOwnershipServiceInterface;
  };
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const { logic, sentry, workOwnership } = createDependencies();
  const work = createDirectWork<{ userId: string; resumed: boolean }, number>({
    runnerName: RUNNER_NAME,
    concurrency: MAX_PARALLEL_USERS,
    keyOf: ({ userId }) => userId,
    activity,
    run: (input) => {
      const key = `${RUNNER_NAME}:${input.userId}`;
      return input.resumed
        ? workOwnership
            .runIfFree(key, logic.runImport(input))
            .pipe(Effect.map((owned) => (owned.acquired ? owned.result : 0)))
        : workOwnership.hold(key, logic.runImport(input));
    },
  });

  function reportError(error: unknown) {
    // A stop leaves the import unfinished, and the next start resumes it.
    if (isWorkerStop(error)) return;
    logger.error("[x-history-import-runner] failed", { error });
    sentry.captureException(error, {
      context: "background-workers.x-history-import",
    });
  }

  return {
    async start() {
      // A failed list must not stop the start of the other runners.
      const userIds = await runBoundaryEffect(
        logic.listUnfinishedImportUserIds().pipe(
          Effect.catch((error) =>
            Effect.sync((): string[] => {
              reportError(error);
              return [];
            }),
          ),
        ),
      );
      for (const userId of userIds) {
        void work.submit({ userId, resumed: true }).catch(reportError);
      }
    },
    async run(payload: unknown) {
      const { userId } = getWorkerPayload(payload);
      if (typeof userId !== "string" || !userId) {
        throw new Error("X history import needs a userId");
      }
      try {
        return {
          ok: true,
          processedCount: await work.submit({ userId, resumed: false }),
        };
      } catch (error) {
        reportError(error);
        throw error;
      }
    },
    stop: () => work.stop(),
  };
}
