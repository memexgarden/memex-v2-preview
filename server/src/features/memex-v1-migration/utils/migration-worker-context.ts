import type {
  SaveContentItemInput,
  SaveContentOutput,
  SaveContentUrlOutput,
} from "@app/common/features/page-interactions/handlers/types";
import type { BackendDatabaseClient } from "../../core/database/database";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type { BackendContext } from "../../core/handlers/wrapper-types";
import type { BackendSentryServiceInterface } from "../../error-handling/types";
import type {
  MemexV1MigrationProgressStorage,
  MigrationProcessingCheckpoint,
  MigrationProcessingRequestProgress,
} from "../storage/memex-v1-migration-progress-storage";
import type { MemexV1FirestoreSource } from "./source";

/** The steps of the save pipeline that continue a durable processing request. */
type MigrationContentPipeline = {
  saveContentEntityWithProcessingRequest: (params: {
    payload: SaveContentItemInput;
    deps: FunctionHandlerDeps;
    processingRequestId: string;
  }) => Promise<SaveContentOutput | SaveContentUrlOutput>;
  resumeContentIndexing: (params: {
    deps: FunctionHandlerDeps;
    processingRequestId: string;
    ignoreStaleness?: boolean;
    rerunIncomplete?: boolean;
  }) => Promise<boolean>;
};

export type MigrationRun = {
  id: string;
  legacy_firebase_uid: string;
  destination_user_id: string;
  consecutive_failures: number;
  status: string;
  stage?: string;
};

/** The progress of the run that the worker handles now. */
type MigrationProgress = {
  completedContent: Map<string, string>;
  completedAnnotations: Set<string>;
  itemFailures: Map<string, string>;
  requests: Map<string, MigrationProcessingRequestProgress>;
  pendingCheckpoints: Map<string, MigrationProcessingCheckpoint>;
};

type MigrationActivity = {
  /** The run that the worker imports. Empty during an admin operation. */
  runId: string | null;
  /** Set when no more items may start. */
  stopped: Error | null;
};

/**
 * What the worker owns. A migration step takes only the members that it uses,
 * so its parameter type shows which state it can change.
 */
export type MigrationWorkerContext = {
  readonly db: BackendDatabaseClient;
  readonly source: MemexV1FirestoreSource;
  readonly contentPipeline: MigrationContentPipeline;
  readonly progressStorage: MemexV1MigrationProgressStorage;
  readonly backendContext: BackendContext;
  readonly backendSentry: BackendSentryServiceInterface;
  readonly createFunctionDeps: (
    userId: string,
    onBackgroundTask?: (task: Promise<unknown>) => void,
  ) => FunctionHandlerDeps;
  readonly progress: MigrationProgress;
  readonly activity: MigrationActivity;
};
