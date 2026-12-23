export const MIGRATION_SETTINGS_KEY = "firestoreMigrationV1";

export const MIGRATION_EXECUTION_KEY = "firestoreMigrationV1Execution";

export const DEFAULT_CHUNK_SIZE = 10;

export const MAX_CHUNK_SIZE = 100;

export const IN_QUERY_CHUNK_SIZE = 200;

export const INDEXING_STEP_LIMIT = 100;

export const INDEXING_ENTITY_TIMEOUT_MS = 45_000;

export const EXECUTION_LOCK_TTL_MS = 120_000;

export const TEXT_ENCODER = new TextEncoder();

export const DELTA_SINCE_FALLBACK_ISO = "1970-01-01T00:00:00.000Z";

export const MIGRATION_WORKER_HEADER = "x-memex-migration-worker-token";

export const MIGRATION_WORKER_USER_HEADER = "x-memex-migration-user-id";

export const DEFAULT_LEGACY_IMAGE_WORKER_URL =
  "https://cloudfare-memex.memex.workers.dev";

export const YOUTUBE_SHARED_TRANSCRIPT_COLLECTION_NAMES = [
  "youtubeTranscriptsAndSummaries",
  "YouTubetranscriptsandsummaries",
];

export const EXTERNAL_CONTENT_TYPES = new Set([
  "youtube",
  "twitter",
  "reddit",
  "linkedin",
]);

export const DETERMINISTIC_USER_OWNED_CONTENT_TYPES = new Set(["web"]);
