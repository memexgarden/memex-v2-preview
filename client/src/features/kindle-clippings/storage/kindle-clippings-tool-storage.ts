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

const LAST_MANUAL_IMPORT_STARTED_AT_ID = "last-manual-import-started-at";

export interface KindleClippingsToolStorageInterface {
  getLastSuccessfulParseTime(): Effect.Effect<number | null, unknown>;
  storeLastSuccessfulParseTime(timestamp: number): Promise<void>;
  getLastImportState(): Effect.Effect<StoredKindleClippingsImportState | null>;
  saveLastImportState(
    state: Omit<StoredKindleClippingsImportState, "id">,
  ): Promise<void>;
  deleteLastImportState(): Promise<void>;
  getLastManualImportStartedAt(): Effect.Effect<number | null>;
  saveLastManualImportStartedAt(startedAt: number): Promise<void>;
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

  async saveLastImportState(
    state: Omit<StoredKindleClippingsImportState, "id">,
  ): Promise<void> {
    try {
      const db = await this.db.open();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        store.put({ ...state, id: LAST_IMPORT_STATE_ID });
        transaction.oncomplete = () => resolve();
        transaction.onabort = () =>
          reject(
            transaction.error ??
              new Error("Kindle import state save was aborted"),
          );
      });
    } catch (error) {
      if (!this.db.isUnavailableError(error)) {
        this.deps.logger.error("Failed to save Kindle clipping import state", {
          error,
        });
      }
      throw error;
    }
  }

  async deleteLastImportState(): Promise<void> {
    try {
      const db = await this.db.open();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        transaction.objectStore(this.storeName).delete(LAST_IMPORT_STATE_ID);
        transaction.oncomplete = () => resolve();
        transaction.onabort = () =>
          reject(
            transaction.error ??
              new Error("Kindle import state deletion was aborted"),
          );
      });
    } catch (error) {
      if (!this.db.isUnavailableError(error)) {
        this.deps.logger.error(
          "Failed to delete Kindle clipping import state",
          {
            error,
          },
        );
      }
      throw error;
    }
  }

  getLastManualImportStartedAt(): Effect.Effect<number | null> {
    return this.readImport<{ startedAt?: unknown }>(
      LAST_MANUAL_IMPORT_STARTED_AT_ID,
    ).pipe(
      Effect.map((row) =>
        typeof row?.startedAt === "number" ? row.startedAt : null,
      ),
    );
  }

  async saveLastManualImportStartedAt(startedAt: number): Promise<void> {
    try {
      const db = await this.db.open();
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(this.storeName, "readwrite");
        const store = transaction.objectStore(this.storeName);
        store.put({
          id: LAST_MANUAL_IMPORT_STARTED_AT_ID,
          startedAt,
        });

        transaction.oncomplete = () => {
          resolve();
        };

        transaction.onerror = () => {
          reject(transaction.error);
        };
      });
    } catch (error) {
      if (!this.db.isUnavailableError(error)) {
        this.deps.logger.error(
          "Failed to save Kindle clipping manual import watermark",
          { error },
        );
      }
    }
  }
}
