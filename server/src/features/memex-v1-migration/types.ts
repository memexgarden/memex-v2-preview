export const MEMEX_V1_FIREBASE_PROJECT_ID = "worldbrain-1057";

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

export interface MemexV1StoredWebHtmlServiceInterface {
  readStoredWebHtml(
    legacyFirebaseUid: string,
    sourceId: string,
  ): Promise<string | null>;
}
