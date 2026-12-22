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

export type MigrationRun = {
  id: string;
  legacy_firebase_uid: string;
  destination_user_id: string;
  consecutive_failures: number;
  status: string;
  stage?: string;
  lease_owner: string | null;
  lease_expires_at: string | null;
  started_at?: string | null;
};

/** The progress of the run that the worker handles now. */
type MigrationProgress = {
  completedContent: Map<string, string>;
  completedAnnotations: Set<string>;
  itemFailures: Map<string, string>;
  requests: Map<string, MigrationProcessingRequestProgress>;
  pendingCheckpoints: Map<string, MigrationProcessingCheckpoint>;
};

type MigrationLease = {
  active: { runId: string; workerId: string } | null;
  error: unknown;
};

/**
 * What the worker owns. A migration step takes only the members that it uses,
 * so its parameter type shows which state it can change.
 */
export type MigrationWorkerContext = {
  readonly db: BackendDatabaseClient;
  readonly source: MemexV1FirestoreSource;
  readonly progressStorage: MemexV1MigrationProgressStorage;
  readonly backendContext: BackendContext;
  readonly backendSentry: BackendSentryServiceInterface;
  readonly createFunctionDeps: (userId: string) => FunctionHandlerDeps;
  readonly progress: MigrationProgress;
  readonly lease: MigrationLease;
};
