import { Effect } from "effect";
import type { CommonJson } from "@app/common/features/core/database/database-client-types";
import {
  asPromptTemplate,
  DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
  type PromptTemplateStorageRow,
} from "@app/common/features/prompt-templates/storage/prompt-templates-storage";
import type {
  PromptTemplate,
  PromptTemplateCollectionId,
} from "@app/common/features/prompt-templates/storage/types";
import { IndexedDbAdapter } from "@/features/core/utils/indexed-db-adapter";

const DB_NAME = "memex-prompt-templates";
const DB_VERSION = 1;
const TEMPLATE_STORE = "user_prompt_templates";
const METADATA_STORE = "metadata";
const USER_UPDATED_AT_INDEX = "user_id_updated_at";
const USER_ID_INDEX = "user_id";

interface PromptTemplateMirrorRow {
  id: string;
  user_id: string;
  data: CommonJson;
  created_at: number;
  updated_at: number;
  deleted_at: number | null;
}

interface PromptTemplateMirrorMetadata {
  key: string;
  value: unknown;
}

type PromptTemplatesMirrorAdapter = Pick<
  IndexedDbAdapter,
  "getAllFromIndex" | "putMany" | "put" | "isUnavailableError"
>;

type PromptTemplatesIndexedDbStorageDeps = {
  getIndexedDBFactory: () => IDBFactory | undefined;
};

export class PromptTemplatesIndexedDbStorage {
  private readonly adapter: PromptTemplatesMirrorAdapter = new IndexedDbAdapter(
    {
      dbName: DB_NAME,
      version: DB_VERSION,
      getIndexedDBFactory: () => this.deps.getIndexedDBFactory(),
      stores: [
        {
          name: TEMPLATE_STORE,
          keyPath: "id",
          indexes: [
            {
              name: USER_ID_INDEX,
              keyPath: "user_id",
            },
            {
              name: "updated_at",
              keyPath: "updated_at",
            },
            {
              name: USER_UPDATED_AT_INDEX,
              keyPath: ["user_id", "updated_at"],
            },
          ],
        },
        {
          name: METADATA_STORE,
          keyPath: "key",
        },
      ],
    },
  );

  constructor(private readonly deps: PromptTemplatesIndexedDbStorageDeps) {}

  private isUnavailableError(error: unknown): boolean {
    return this.adapter.isUnavailableError(error);
  }

  private toMirrorRow(row: PromptTemplateStorageRow): PromptTemplateMirrorRow {
    return {
      id: row.id,
      user_id: row.user_id,
      data: row.data,
      created_at: this.toTimestamp(row.created_at),
      updated_at: this.toTimestamp(row.updated_at),
      deleted_at:
        row.deleted_at == null ? null : this.toTimestamp(row.deleted_at),
    };
  }

  private toTimestamp(value: string | number): number {
    return typeof value === "number" ? value : new Date(value).getTime();
  }

  private getRowCollectionId(row: Pick<PromptTemplateMirrorRow, "data">) {
    return asPromptTemplate(row.data).collectionId;
  }

  getPromptTemplates(
    userId: string,
    options?: { collectionId?: PromptTemplateCollectionId },
  ): Effect.Effect<PromptTemplate[]> {
    return Effect.gen({ self: this }, function* () {
      const collectionId =
        options?.collectionId ?? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID;
      const rows = yield* this.getRowsForUser(userId);
      try {
        return rows
          .filter(
            (row) =>
              row.deleted_at == null &&
              this.getRowCollectionId(row) === collectionId,
          )
          .map((row) => asPromptTemplate(row.data, row));
      } catch (error) {
        if (!this.isUnavailableError(error)) {
          console.error("Failed to read prompt template cache:", error);
        }
        return [];
      }
    });
  }

  getRowsForUser(userId: string): Effect.Effect<PromptTemplateMirrorRow[]> {
    return this.adapter
      .getAllFromIndex<PromptTemplateMirrorRow>({
        storeName: TEMPLATE_STORE,
        indexName: USER_ID_INDEX,
        query: userId,
      })
      .pipe(
        Effect.catch((error) => {
          if (!this.isUnavailableError(error)) {
            console.error("Failed to read prompt template rows:", error);
          }
          return Effect.succeed([]);
        }),
      );
  }

  getMaxUpdatedAt(userId: string): Effect.Effect<number> {
    return this.getRowsForUser(userId).pipe(
      Effect.map((rows) =>
        rows.reduce(
          (maxUpdatedAt, row) => Math.max(maxUpdatedAt, row.updated_at),
          0,
        ),
      ),
    );
  }

  /** A started write finishes. The mirror can miss it, so a failure is only logged. */
  private write(
    write: Effect.Effect<void, unknown>,
    failureMessage: string,
  ): Effect.Effect<void> {
    return write.pipe(
      Effect.catch((error) =>
        Effect.sync(() => {
          if (!this.isUnavailableError(error)) {
            console.error(failureMessage, error);
          }
        }),
      ),
      Effect.uninterruptible,
    );
  }

  putRows(rows: PromptTemplateStorageRow[]): Effect.Effect<void> {
    return this.write(
      this.adapter.putMany(
        TEMPLATE_STORE,
        rows.map((row) => this.toMirrorRow(row)),
      ),
      "Failed to write prompt template cache:",
    );
  }

  setMetadata(key: string, value: unknown): Effect.Effect<void> {
    return this.write(
      this.adapter.put<PromptTemplateMirrorMetadata>(METADATA_STORE, {
        key,
        value,
      }),
      "Failed to write prompt template metadata:",
    );
  }
}
