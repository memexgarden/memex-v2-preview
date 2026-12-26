export const MEMEX_V1_FIREBASE_PROJECT_ID = "worldbrain-1057";

/** How many users' runs one process imports at the same time. */
export const MAX_CONCURRENT_MIGRATION_RUNS = 5;

export type MigrationAdminOperation =
  | "migrate-stored-pdfs"
  | "retry-failed-content"
  | "repair-annotation-images"
  | "repair-missing-annotation-parents"
  | "process-focused-pending-content";

export interface MigrationAdminRequest {
  operation: MigrationAdminOperation;
  payload: unknown;
  credentials: {
    bearerToken: string;
    apiKey: string;
    retryToken?: string;
  };
}

export interface MigrationAdminResponse {
  status: number;
  body: unknown;
}

export class UnreadableBodyError extends Error {
  readonly name = "UnreadableBodyError";
}

/** No complete answer says whether the credentials are valid. */
export class MigrationAdminCredentialsUnverifiedError extends Error {
  readonly name = "MigrationAdminCredentialsUnverifiedError";
}

export interface MemexV1StoredWebHtmlServiceInterface {
  readStoredWebHtml(
    legacyFirebaseUid: string,
    sourceId: string,
  ): Promise<string | null>;
}
