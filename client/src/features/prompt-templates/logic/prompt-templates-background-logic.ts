import { Effect, Cause } from "effect";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { PromptTemplate } from "@app/common/features/prompt-templates/storage/types";
import {
  asPromptTemplate,
  DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
  type PromptTemplateStorageRow,
} from "@app/common/features/prompt-templates/storage/prompt-templates-storage";
import type { PromptTemplateCollectionId } from "@app/common/features/prompt-templates/storage/types";
import type {
  PromptTemplatesBackgroundRemoteInterface,
  PromptTemplatesBackgroundEvent,
  PromptTemplatesBackgroundState,
  PromptTemplateWriteResult,
} from "./types";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";

export interface PromptTemplatesBackgroundDeps extends BackgroundModuleDeps {}

export class PromptTemplatesBackgroundLogic extends LogicWithRPC<
  PromptTemplatesBackgroundDeps,
  PromptTemplatesBackgroundState,
  PromptTemplatesBackgroundEvent,
  PromptTemplatesBackgroundRemoteInterface
> {
  remoteInterface: PromptTemplatesBackgroundRemoteInterface = {
    savePromptTemplate: this.savePromptTemplate,
    getPromptTemplates: this.getPromptTemplates,
    getCachedPromptTemplates: this.getCachedPromptTemplates,
    syncPromptTemplates: this.syncPromptTemplates,
    deletePromptTemplate: this.deletePromptTemplate,
    events: this.events,
  };

  constructor(deps: PromptTemplatesBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  private getCollectionId(options?: {
    collectionId?: PromptTemplateCollectionId;
  }): PromptTemplateCollectionId {
    return options?.collectionId ?? DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID;
  }

  private requireCurrentUserId(expected?: string) {
    return Effect.gen({ self: this }, function* () {
      const user = yield* Effect.tryPromise({
        try: () => this.deps.services.auth.getCurrentUser(),
        catch: (error) => error,
      });
      if (expected !== undefined && user?.uid !== expected)
        return yield* Effect.interrupt;
      if (!user)
        return yield* Effect.fail(new Error("User is not authenticated"));
      return user.uid;
    });
  }

  private cachedTemplates(
    userId: string,
    collectionId: PromptTemplateCollectionId,
  ) {
    return this.deps.storage.promptTemplatesMirror
      .getPromptTemplates(userId, { collectionId })
      .pipe(Effect.tap(() => this.requireCurrentUserId(userId)));
  }

  savePromptTemplate(
    templates: PromptTemplate[],
    options?: { collectionId?: PromptTemplateCollectionId },
  ) {
    return Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const collectionId = this.getCollectionId(options);
        const userId = yield* this.requireCurrentUserId();
        yield* Effect.promise(() =>
          this.deps.storage.promptTemplates.savePromptTemplate(
            userId,
            templates,
            { collectionId },
          ),
        );
        return yield* this.refreshAfterWrite(userId);
      }),
    );
  }

  getPromptTemplates(options?: { collectionId?: PromptTemplateCollectionId }) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const collectionId = this.getCollectionId(options);
          const userId = yield* this.requireCurrentUserId();
          const cached = yield* this.cachedTemplates(userId, collectionId);
          if (cached.length > 0) return cached;
          const rows = yield* this.readAndMirrorRows({
            userId,
            updatedAfter: 0,
          });
          const collectionRows = rows.filter(
            (row) =>
              asPromptTemplate(row.data, row).collectionId === collectionId,
          );
          return collectionRows.length === 0
            ? null
            : this.mapRowsToVisibleTemplates(collectionRows, collectionId);
        }),
        signal,
      ),
    );
  }

  getCachedPromptTemplates(options?: {
    collectionId?: PromptTemplateCollectionId;
  }) {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const userId = yield* this.requireCurrentUserId();
          return yield* this.cachedTemplates(
            userId,
            this.getCollectionId(options),
          );
        }),
        signal,
      ),
    );
  }

  syncPromptTemplates(options?: {
    forceFull?: boolean;
    collectionId?: PromptTemplateCollectionId;
  }): Promise<PromptTemplate[]> {
    return this.withRpcReadSignal((signal) =>
      runRpcRead(
        Effect.gen({ self: this }, function* () {
          const collectionId = this.getCollectionId(options);
          const userId = yield* this.requireCurrentUserId();
          let localMaxUpdatedAt = 0;
          if (!options?.forceFull) {
            localMaxUpdatedAt =
              yield* this.deps.storage.promptTemplatesMirror.getMaxUpdatedAt(
                userId,
              );
            yield* this.requireCurrentUserId(userId);
          }
          const rows = yield* this.readAndMirrorRows({
            userId,
            updatedAfter: localMaxUpdatedAt,
          });
          return localMaxUpdatedAt === 0
            ? this.mapRowsToVisibleTemplates(rows, collectionId)
            : yield* this.cachedTemplates(userId, collectionId);
        }),
        signal,
      ),
    );
  }

  private readAndMirrorRows({
    userId,
    updatedAfter,
  }: {
    userId: string;
    updatedAfter: number;
  }) {
    return Effect.gen({ self: this }, function* () {
      const { promptTemplates, promptTemplatesMirror } = this.deps.storage;
      const rows = yield* updatedAfter > 0
        ? promptTemplates.getPromptTemplateRowsUpdatedAfter(
            userId,
            updatedAfter,
          )
        : promptTemplates.getPromptTemplateRows(userId, {
            includeDeleted: true,
          });
      yield* this.requireCurrentUserId(userId);
      // Once the mirror write starts, its timestamp must finish with it.
      yield* Effect.uninterruptible(
        Effect.gen(function* () {
          yield* Effect.promise(() => promptTemplatesMirror.putRows(rows));
          yield* Effect.promise(() =>
            promptTemplatesMirror.setMetadata(
              "lastSyncCompletedAt",
              Date.now(),
            ),
          );
        }),
      );
      yield* this.requireCurrentUserId(userId);
      return rows;
    });
  }

  private refreshAfterWrite(
    userId: string,
  ): Effect.Effect<PromptTemplateWriteResult> {
    return this.requireCurrentUserId(userId).pipe(
      Effect.flatMap(() => this.readAndMirrorRows({ userId, updatedAfter: 0 })),
      Effect.as("synced" as const),
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause))
          return Effect.succeed("sync-failed" as const);
        this.deps.services.errorHandling.captureError(Cause.squash(cause), {
          context: "prompt-templates:refresh-after-write",
          errorClass: "yellow",
        });
        return Effect.succeed("sync-failed" as const);
      }),
    );
  }

  deletePromptTemplate(
    templateId: string,
    options?: { collectionId?: PromptTemplateCollectionId },
  ) {
    return Effect.runPromise(
      Effect.gen({ self: this }, function* () {
        const collectionId = this.getCollectionId(options);
        const userId = yield* this.requireCurrentUserId();
        yield* this.deps.storage.promptTemplates.deletePromptTemplate(
          userId,
          templateId,
          { collectionId },
        );
        return yield* this.refreshAfterWrite(userId);
      }),
    );
  }

  private mapRowsToVisibleTemplates(
    rows: PromptTemplateStorageRow[],
    collectionId: PromptTemplateCollectionId,
  ): PromptTemplate[] {
    return rows
      .filter((row) => row.deleted_at == null)
      .map((row) => asPromptTemplate(row.data, row))
      .filter((template) => template.collectionId === collectionId);
  }
}
