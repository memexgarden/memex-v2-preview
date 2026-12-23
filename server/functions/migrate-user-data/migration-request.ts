import { getServiceRoleKey } from "../_shared/wrapper.ts";
import {
  type FirestoreClientLike,
  FirestoreOverrideClient,
  FirestoreRestClient,
  type StorageClientLike,
  StorageOverrideClient,
  StorageRestClient,
  getServiceAccountFromEnv,
} from "./firestore-client.ts";
import {
  DEFAULT_CHUNK_SIZE,
  MAX_CHUNK_SIZE,
  MIGRATION_WORKER_HEADER,
} from "./migration-constants.ts";
import type {
  MigrateInput,
  MigrationSourceKind,
  MigrationSourceOverride,
} from "./types.ts";

function isLocalApiEnv(requestUrl?: string): boolean {
  const url =
    requestUrl ??
    process.env.MEMEX_API_URL ??
    process.env.LOCAL_MEMEX_URL ??
    "";
  return (
    url.includes("127.0.0.1") ||
    url.includes("localhost") ||
    url.includes(":54321")
  );
}

export function isMigrationWorkerRequest(request: Request): boolean {
  const expected = getServiceRoleKey().trim();
  const actual = request.headers.get(MIGRATION_WORKER_HEADER)?.trim() ?? "";
  if (!expected || expected.length !== actual.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < expected.length; index += 1) {
    difference |= expected.charCodeAt(index) ^ actual.charCodeAt(index);
  }
  return difference === 0;
}

export function assertSourceOverrideAllowed(request: Request): void {
  if (isLocalApiEnv(request.url)) {
    return;
  }

  const expectedKey = process.env.MIGRATION_SOURCE_OVERRIDE_KEY;
  const suppliedKey = request.headers.get("x-memex-migration-source-key");
  if (expectedKey && suppliedKey === expectedKey) {
    return;
  }

  throw new Error(
    "sourceOverride is disabled for this deployment. Configure MIGRATION_SOURCE_OVERRIDE_KEY and provide x-memex-migration-source-key from the operator wrapper.",
  );
}

export function createFirestoreClient(
  legacyFirebaseUid: string,
  sourceOverride?: MigrationSourceOverride,
): FirestoreClientLike {
  if (sourceOverride) {
    return new FirestoreOverrideClient(legacyFirebaseUid, sourceOverride);
  }
  const serviceAccount = getServiceAccountFromEnv();
  return new FirestoreRestClient(serviceAccount);
}

export function createStorageClient(
  legacyFirebaseUid: string,
  sourceOverride?: MigrationSourceOverride,
): StorageClientLike {
  if (sourceOverride) {
    return new StorageOverrideClient(legacyFirebaseUid);
  }
  const serviceAccount = getServiceAccountFromEnv();
  return new StorageRestClient(serviceAccount);
}

export function getChunkSize(input: MigrateInput): number {
  const raw = Number(input.maxDocsPerStep ?? DEFAULT_CHUNK_SIZE);
  if (!Number.isFinite(raw)) return DEFAULT_CHUNK_SIZE;
  return Math.max(1, Math.min(Math.floor(raw), MAX_CHUNK_SIZE));
}

export function resolveMigrationSourceKind(
  input: MigrateInput,
): MigrationSourceKind {
  const inferredSource = input.sourceOverride
    ? "local-source-override"
    : "firebase-production";
  const source = input.source ?? inferredSource;

  if (source === "local-source-override" && !input.sourceOverride) {
    throw new Error(
      'source="local-source-override" requires sourceOverride data from the operator wrapper.',
    );
  }
  if (source === "firebase-production" && input.sourceOverride) {
    throw new Error(
      'sourceOverride cannot be used with source="firebase-production".',
    );
  }
  return source;
}
