import { createRunnerLogger } from "../../utils/runner-logger";
import { invokeDirectFunction } from "../../../core/live/direct-invoke";
import { isRegisteredUnaryFunctionName } from "../../../cloud-functions/utils/registry";
import { setupDatabaseDeps } from "../../../core/live/setup-deps";
import type { FunctionHandlerDeps } from "../../../core/handlers/types";
import {
  createWorkerApiUrlGetter,
  pdfSourceStorageBucket,
} from "../dependencies";
import {
  parsePositiveInteger,
  type BackgroundWorkerActivityReporter,
} from "../../types";
import {
  createClaimedJobTracker,
  createWorkerScope,
  type WorkerScope,
} from "../worker-scopes";

const DEFAULT_SWEEP_INTERVAL_MS = 30_000;
const MIN_SWEEP_INTERVAL_MS = 5_000;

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

export function createXHistoryImportRunner({
  activity,
  consoleLike,
  createLogic = () => {
    const deps = createXSyncWorkerFunctionDeps();
    return deps.xSyncWorkflow.createLogic(deps);
  },
}: {
  activity?: BackgroundWorkerActivityReporter;
  consoleLike?: Pick<Console, "error">;
  createLogic?: () => {
    runImportStep: () => Promise<{ claimed: boolean }>;
  };
} = {}) {
  const logger = createRunnerLogger(consoleLike);
  const activeJobs = createClaimedJobTracker();
  let runnerScope: WorkerScope | null = null;
  let activeDrain: Promise<void> | null = null;
  let stopping = false;

  async function drain() {
    const finishCheck = activity?.beginWorkCheck("x-history-import");
    let didWork = false;
    await activeJobs.runPromise(async (job) => {
      job.addFinalizer(() => {
        finishCheck?.({ didWork, hasPendingWork: false });
      });
      const logic = createLogic();
      // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- stopping is mutated asynchronously by stop() while awaiting
      while (!stopping && (await logic.runImportStep()).claimed) {
        didWork = true;
        activity?.noteWorkActivity("x-history-import");
        // Each step holds one user's lease, so users take turns.
      }
    });
  }

  function runDrain() {
    activeDrain ??= drain().finally(() => {
      activeDrain = null;
    });
    return activeDrain;
  }

  function runBackgroundDrain() {
    void runDrain().catch((error: unknown) => {
      logger.error("[x-history-import-runner] failed", { error });
    });
  }

  return {
    async start() {
      if (runnerScope && !runnerScope.isStopping) return;
      stopping = false;
      const scope = createWorkerScope();
      runnerScope = scope;
      await scope.registerFinalizer(() => activeJobs.drain());
      scope.registerInterval({
        delayMs: parsePositiveInteger(
          process.env.X_HISTORY_IMPORT_SWEEP_INTERVAL_MS,
          DEFAULT_SWEEP_INTERVAL_MS,
          MIN_SWEEP_INTERVAL_MS,
        ),
        callback: () => {
          if (!stopping) {
            runBackgroundDrain();
          }
        },
      });
      runBackgroundDrain();
    },
    async stop() {
      stopping = true;
      const scope = runnerScope;
      runnerScope = null;
      if (scope) {
        await scope.close();
      } else {
        await activeJobs.drain();
      }
    },
    async run() {
      await runDrain();
      return { ok: true };
    },
  };
}
