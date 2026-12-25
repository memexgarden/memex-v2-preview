import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import { IndexedDbAdapter } from "@/features/core/utils/indexed-db-adapter";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import {
  LAST_IMPORT_STATE_ID,
  type StoredKindleClippingsImportState,
} from "./types";

const LAST_SUCCESSFUL_PARSE_STORAGE_KEY =
  "kindle-clippings-viewer:last-successful-parse-at";

/** Each account has its own row. Rows without an account are not read. */
const getManualImportStartedAtId = (userId: string) =>
  `last-manual-import-started-at:${userId}`;

export interface KindleClippingsToolStorageInterface {
  getLastSuccessfulParseTime(): Effect.Effect<number | null, unknown>;
  storeLastSuccessfulParseTime(timestamp: number): Promise<void>;
  getLastImportState(): Effect.Effect<StoredKindleClippingsImportState | null>;
  saveLastImportState(
    state: Omit<StoredKindleClippingsImportState, "id">,
  ): Effect.Effect<void, unknown>;
  deleteLastImportState(): Effect.Effect<void, unknown>;
  getLastManualImportStartedAt(userId: string): Effect.Effect<number | null>;
  saveLastManualImportStartedAt(params: {
    userId: string;
    startedAt: number;
  }): Effect.Effect<void>;
}

export class KindleClippingsToolStorage implements KindleClippingsToolStorageInterface {
  private readonly storeName = "imports";
  private readonly db: IndexedDbAdapter;

  constructor(
    private readonly deps: {
      storage: BrowserStorageArea;
      getIndexedDB: () => IDBFactory | undefined;
      logger: LoggerServiceInterface;
    },
  ) {
    this.db = new IndexedDbAdapter({
      dbName: "kindle-clippings-tool-import-state",
      version: 1,
      getIndexedDBFactory: deps.getIndexedDB,
      stores: [{ name: this.storeName, keyPath: "id" }],
    });
  }

  getLastSuccessfulParseTime(): Effect.Effect<number | null, unknown> {
    // Extension storage has no abort. An interrupted reader stops waiting.
    return Effect.tryPromise({
      try: () => this.deps.storage.get(LAST_SUCCESSFUL_PARSE_STORAGE_KEY),
      catch: (error) => error,
    }).pipe(
      Effect.map((values) => {
        const value = values[LAST_SUCCESSFUL_PARSE_STORAGE_KEY];
        return typeof value === "number" && Number.isFinite(value)
          ? value
          : null;
      }),
    );
  }

  storeLastSuccessfulParseTime(timestamp: number): Promise<void> {
    return this.deps.storage.set({
      [LAST_SUCCESSFUL_PARSE_STORAGE_KEY]: timestamp,
    });
  }

  /** A failed read logs the error and gives null. An interrupted read does neither. */
  private readImport<T>(id: string): Effect.Effect<T | null> {
    return this.db.get<T>(this.storeName, id).pipe(
      Effect.catch((error) => {
        if (!this.db.isUnavailableError(error)) {
          this.deps.logger.error("Kindle clipping import read failed", {
            id,
            error,
          });
        }
        return Effect.succeed(null);
      }),
    );
  }

  getLastImportState(): Effect.Effect<StoredKindleClippingsImportState | null> {
    return this.readImport<StoredKindleClippingsImportState>(
      LAST_IMPORT_STATE_ID,
    );
  }

  /** A started write finishes. A failed one logs the error and fails. */
  private write(
    logFailure: (error: unknown) => void,
    write: Effect.Effect<void, unknown>,
  ): Effect.Effect<void, unknown> {
    return write.pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (!this.db.isUnavailableError(error)) logFailure(error);
        }),
      ),
      Effect.uninterruptible,
    );
  }

  saveLastImportState(
    state: Omit<StoredKindleClippingsImportState, "id">,
  ): Effect.Effect<void, unknown> {
    return this.write(
      (error) =>
        this.deps.logger.error("Failed to save Kindle clipping import state", {
          error,
        }),
      this.db.put(this.storeName, { ...state, id: LAST_IMPORT_STATE_ID }),
    );
  }

  deleteLastImportState(): Effect.Effect<void, unknown> {
    return this.write(
      (error) =>
        this.deps.logger.error(
          "Failed to delete Kindle clipping import state",
          { error },
        ),
      this.db.delete(this.storeName, LAST_IMPORT_STATE_ID),
    );
  }

  getLastManualImportStartedAt(userId: string): Effect.Effect<number | null> {
    return this.readImport<{ startedAt?: unknown }>(
      getManualImportStartedAtId(userId),
    ).pipe(
      Effect.map((row) =>
        typeof row?.startedAt === "number" ? row.startedAt : null,
      ),
    );
  }

  /** The import itself is saved at this point, so a failure is only logged. */
  saveLastManualImportStartedAt({
    userId,
    startedAt,
  }: {
    userId: string;
    startedAt: number;
  }): Effect.Effect<void> {
    return this.write(
      (error) =>
        this.deps.logger.error(
          "Failed to save Kindle clipping manual import watermark",
          { error },
        ),
      this.db.put(this.storeName, {
        id: getManualImportStartedAtId(userId),
        startedAt,
      }),
    ).pipe(Effect.ignore);
  }
}
