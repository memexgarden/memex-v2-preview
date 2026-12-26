import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type {
  InstanceFeatureSettings,
  InstanceSearchBackfill,
} from "@app/common/features/self-hosting/utils/feature-settings";
import { requestWorkerRun } from "../../core/utils/request-worker-run";
import { backgroundWorkerServiceAuth } from "../../core/utils/background-worker-service-auth";
import type { InstanceSetupStorage } from "../storage/instance-setup-storage";

const QUEUE_BATCH_SIZE = 2_000;
const FUNCTIONS_START_TIMEOUT_MS = 30_000;

const canReadPdfs = (
  settings: Pick<InstanceFeatureSettings, "openRouter" | "memexServices">,
): boolean =>
  settings.openRouter.configured || settings.memexServices.connected;

/** Lets the functions embed the queued chunks in the background. */
function startPendingEmbeddings(params: {
  functionsUrl?: string;
  backgroundWorkerServiceToken: string;
}): Effect.Effect<void, unknown> {
  const { functionsUrl } = params;
  if (!functionsUrl) {
    return Effect.fail(
      new Error(
        "Missing required environment variable: SERVERLESS_FUNCTIONS_ORIGIN",
      ),
    );
  }
  return Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(
        `${functionsUrl}/api/v1/functions/resume-content-processing`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            [backgroundWorkerServiceAuth.headerName]:
              params.backgroundWorkerServiceToken,
          },
          body: "{}",
          signal: combineSignals(
            AbortSignal.timeout(FUNCTIONS_START_TIMEOUT_MS),
            signal,
          ),
        },
      );
      const body = await response.text();
      if (!response.ok) {
        throw new Error(
          `The functions could not start the search backfill (HTTP ${response.status}): ${body}`,
        );
      }
    },
    catch: (error) => error,
  });
}

// Indexes the content that was saved without embeddings. With Memex credits
// the work starts at once. A new OpenRouter key works only after a restart,
// and the functions and the PDF ingestion runner take queued work when they
// start.
export function createSearchBackfillRuntime(params: {
  backgroundWorkersUrl?: string;
  functionsUrl?: string;
  backgroundWorkerServiceToken: string;
  /** The key as saved, which the running services may not have yet. */
  readSettings: () => Effect.Effect<
    Pick<InstanceFeatureSettings, "openRouter" | "memexServices">,
    unknown
  >;
  storage: Pick<
    InstanceSetupStorage,
    "countUnembeddedContent" | "queueUnembeddedChunks" | "queueUnreadPdfPages"
  >;
}) {
  const { storage } = params;

  const read = (): Effect.Effect<InstanceSearchBackfill, unknown> =>
    Effect.gen(function* () {
      const [all, withoutPdfs, settings] = yield* Effect.all(
        [
          storage.countUnembeddedContent(true),
          storage.countUnembeddedContent(false),
          params.readSettings(),
        ],
        { concurrency: "unbounded" },
      );
      return canReadPdfs(settings)
        ? { unindexedItems: all, pdfsWithoutKey: 0 }
        : {
            unindexedItems: withoutPdfs,
            pdfsWithoutKey: all - withoutPdfs,
          };
    });

  return {
    read,

    queue(): Effect.Effect<InstanceSearchBackfill, unknown> {
      return Effect.gen(function* () {
        let queued: number;
        do {
          queued = yield* storage.queueUnembeddedChunks(QUEUE_BATCH_SIZE);
        } while (queued === QUEUE_BATCH_SIZE);
        const settings = yield* params.readSettings();
        const readsPdfs = canReadPdfs(settings);
        if (readsPdfs) yield* storage.queueUnreadPdfPages();
        if (!settings.openRouter.restartRequired) {
          yield* startPendingEmbeddings(params);
          if (readsPdfs) {
            yield* requestWorkerRun({
              serviceUrl: params.backgroundWorkersUrl,
              authToken: params.backgroundWorkerServiceToken,
              runnerName: "pdf-ingestion",
              payload: {},
            });
          }
        }
        return yield* read();
      });
    },
  };
}
