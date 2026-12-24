import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { normalizeNamedEntityText } from "@app/common/features/named-entities/types";
import { attempt, attemptSync, attemptWrite } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import type { BackendSentryCaptureOptions } from "../../error-handling/types";
import type { QdrantNamedEntitiesSyncStorageInterface } from "../storage/qdrant-named-entities-sync-storage";
import type {
  QdrantNamedEntitiesStorageInterface,
  QdrantNamedEntityAliasRecord,
} from "../storage/types";
import type { QdrantAliasPointPayload } from "../types";

const DEFAULT_QUEUE_BATCH_SIZE = 500;
const MAX_QUEUE_BATCH_SIZE = 1000;
const DEFAULT_BACKFILL_PAGE_SIZE = 500;
const MAX_BACKFILL_PAGE_SIZE = 1000;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CaptureBackendSentryException = (
  error: unknown,
  options: BackendSentryCaptureOptions,
) => void;

export interface DrainNamedEntityAliasesResult {
  processed: number;
  upserted: number;
  deleted: number;
  batches: number;
}

export interface NamedEntityAliasesBackfillInput {
  pageSize?: number;
  cursor?: string | null;
  restart?: boolean;
  maxPages?: number;
  pruneStale?: boolean;
  force?: boolean;
  shouldStop?: () => boolean;
}

export interface NamedEntityAliasesBackfillResult {
  done: boolean;
  cursor: string | null;
  pagesProcessed: number;
  aliasesScanned: number;
  aliasesUpserted: number;
  aliasesUnchanged: number;
  stalePointsScanned: number;
  stalePointsDeleted: number;
  postgresAliasCount: number;
  qdrantPointCount: number;
}

export interface NamedEntityAliasesSyncStatus {
  collection: string;
  pendingQueueCount: number;
  postgresAliasCount: number;
  qdrantPointCount: number;
  backfillCursor: string | null;
  backfillCompletedAt: string | null;
}

function payloadMatchesAlias(
  payload: QdrantAliasPointPayload | undefined,
  record: QdrantNamedEntityAliasRecord,
): boolean {
  if (!payload) {
    return false;
  }
  const normalized =
    record.normalizedAlias || normalizeNamedEntityText(record.alias);
  return (
    payload.named_entity_id === record.namedEntityId &&
    payload.alias === record.alias &&
    payload.normalized_alias === normalized &&
    payload.alias_text === normalized &&
    payload.kind === record.kind &&
    payload.extraction_certainty === record.extractionCertainty &&
    payload.is_primary === record.isPrimary
  );
}

function validatePageSize(
  value: number | undefined,
  defaultSize: number,
  maxSize: number,
): number {
  if (value === undefined) {
    return defaultSize;
  }
  if (!Number.isInteger(value) || value < 1 || value > maxSize) {
    throw new Error(
      `Named-entity alias sync pageSize must be an integer between 1 and ${maxSize}`,
    );
  }
  return value;
}

function validateBackfillInput(input: NamedEntityAliasesBackfillInput): number {
  if (
    input.maxPages !== undefined &&
    (!Number.isInteger(input.maxPages) || input.maxPages < 1)
  ) {
    throw new Error(
      "Named-entity alias backfill maxPages must be a positive integer",
    );
  }
  if (
    input.cursor !== undefined &&
    input.cursor !== null &&
    !UUID_RE.test(input.cursor)
  ) {
    throw new Error("Named-entity alias backfill cursor must be a valid UUID");
  }
  return validatePageSize(
    input.pageSize,
    DEFAULT_BACKFILL_PAGE_SIZE,
    MAX_BACKFILL_PAGE_SIZE,
  );
}

type DrainInput = { batchSize?: number; shouldStop?: () => boolean };

interface QdrantNamedEntitiesSyncLogicProps {
  storage: QdrantNamedEntitiesSyncStorageInterface;
  qdrant: QdrantNamedEntitiesStorageInterface;
  captureBackendSentryException?: CaptureBackendSentryException;
}

export class QdrantNamedEntitiesSyncLogic extends Logic<
  QdrantNamedEntitiesSyncLogicProps,
  Record<string, never>
> {
  constructor(deps: QdrantNamedEntitiesSyncLogicProps) {
    super({ deps, initialState: {} });
  }

  protected async onInitialize(): Promise<void> {
    try {
      await this.deps.qdrant.ensureCollection();
    } catch (error) {
      this.captureError(error, "named-entities.qdrant-alias-sync.initialize");
      throw error;
    }
  }

  // The runner still uses Promises. Remove these two methods with its change.
  drainQueue(input?: DrainInput): Promise<DrainNamedEntityAliasesResult> {
    return runBoundaryEffect(this.drainQueueEffect(input));
  }

  backfill(
    input?: NamedEntityAliasesBackfillInput,
  ): Promise<NamedEntityAliasesBackfillResult> {
    return runBoundaryEffect(this.backfillEffect(input));
  }

  /** A stop waits for the running batch. The other rows stay in the queue. */
  drainQueueEffect(
    input: DrainInput = {},
  ): Effect.Effect<DrainNamedEntityAliasesResult, unknown> {
    const { storage, qdrant } = this.deps;
    const result: DrainNamedEntityAliasesResult = {
      processed: 0,
      upserted: 0,
      deleted: 0,
      batches: 0,
    };
    const syncBatch = (batchSize: number) =>
      Effect.gen(function* () {
        const batch = yield* attempt(() => storage.listQueueBatch(batchSize));
        if (batch.length === 0) return 0;
        const aliasIds = batch.map((item) => item.aliasId);
        const existingAliases = yield* attempt(() =>
          storage.getAliasesByIds(aliasIds),
        );
        const existingIds = new Set(existingAliases.map((alias) => alias.id));
        const missingIds = aliasIds.filter((id) => !existingIds.has(id));

        if (existingAliases.length > 0) {
          yield* attempt(() => qdrant.upsertAliases(existingAliases));
        }
        if (missingIds.length > 0) {
          yield* attempt(() => qdrant.deleteByAliasIds(missingIds));
        }
        yield* attempt(() => storage.ackQueueBatch(batch));

        result.processed += batch.length;
        result.upserted += existingAliases.length;
        result.deleted += missingIds.length;
        result.batches += 1;
        return batch.length;
      }).pipe(Effect.uninterruptible);

    return Effect.gen(function* () {
      const batchSize = yield* attemptSync(() =>
        validatePageSize(
          input.batchSize,
          DEFAULT_QUEUE_BATCH_SIZE,
          MAX_QUEUE_BATCH_SIZE,
        ),
      );
      while (!input.shouldStop?.()) {
        if ((yield* syncBatch(batchSize)) < batchSize) break;
      }
      return result;
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          this.captureError(error, "named-entities.qdrant-alias-sync.drain", {
            ...result,
          }),
        ),
      ),
    );
  }

  /** A stop waits for the running page. The next run continues after it. */
  backfillEffect(
    input: NamedEntityAliasesBackfillInput = {},
  ): Effect.Effect<NamedEntityAliasesBackfillResult, unknown> {
    const { storage, qdrant } = this.deps;
    const progress = {
      cursor: null as string | null,
      pagesProcessed: 0,
      aliasesScanned: 0,
      aliasesUpserted: 0,
      aliasesUnchanged: 0,
      stalePointsScanned: 0,
      stalePointsDeleted: 0,
    };
    const saveState = (
      state: Parameters<typeof storage.saveBackfillState>[0],
    ) => attemptWrite(() => storage.saveBackfillState(state));

    return Effect.gen({ self: this }, function* () {
      const pageSize = yield* attemptSync(() => validateBackfillInput(input));
      yield* attemptWrite(() => qdrant.ensureCollection({ force: true }));
      if (input.restart) {
        yield* saveState({ backfillCursor: null, backfillCompletedAt: null });
      } else if (input.cursor !== undefined) {
        progress.cursor = input.cursor;
      } else {
        const state = yield* attempt(() => storage.getBackfillState());
        progress.cursor = state.backfillCursor;
      }

      let reachedEnd = false;
      while (
        !reachedEnd &&
        !input.shouldStop?.() &&
        (input.maxPages === undefined ||
          progress.pagesProcessed < input.maxPages)
      ) {
        const page = yield* attempt(() =>
          storage.listAliasesPage({
            afterId: progress.cursor,
            limit: pageSize,
          }),
        );
        if (page.length > 0) {
          const updated = yield* this.updatePage(page, input.force);
          progress.aliasesScanned += page.length;
          progress.aliasesUpserted += updated;
          progress.aliasesUnchanged += page.length - updated;
          progress.pagesProcessed += 1;
          progress.cursor = page[page.length - 1]!.id;
          yield* saveState({ backfillCursor: progress.cursor });
        }
        reachedEnd = page.length < pageSize;
      }

      if (reachedEnd && input.pruneStale !== false) {
        const staleIds = yield* this.findStalePoints(
          pageSize,
          progress,
          input.shouldStop,
        );
        if (staleIds.length > 0 && !input.shouldStop?.()) {
          yield* attemptWrite(() => qdrant.deleteByAliasIds(staleIds));
          progress.stalePointsDeleted = staleIds.length;
        }
      }

      const done = reachedEnd && !input.shouldStop?.();
      if (done) {
        progress.cursor = null;
        yield* saveState({
          backfillCursor: null,
          backfillCompletedAt: new Date().toISOString(),
        });
      }

      const [postgresAliasCount, qdrantPointCount] = yield* attempt(() =>
        Promise.all([storage.countAllAliases(), qdrant.countPoints()]),
      );
      return { done, ...progress, postgresAliasCount, qdrantPointCount };
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          this.captureError(
            error,
            "named-entities.qdrant-alias-sync.backfill",
            {
              cursor: progress.cursor,
              pagesProcessed: progress.pagesProcessed,
              aliasesScanned: progress.aliasesScanned,
              aliasesUpserted: progress.aliasesUpserted,
            },
          ),
        ),
      ),
    );
  }

  private updatePage(
    page: QdrantNamedEntityAliasRecord[],
    force = false,
  ): Effect.Effect<number, unknown> {
    const { qdrant } = this.deps;
    return Effect.gen(function* () {
      let toUpsert = page;
      if (!force) {
        const existing = yield* attempt(() =>
          qdrant.retrieveAliasPayloads(page.map((record) => record.id)),
        );
        toUpsert = page.filter(
          (record) => !payloadMatchesAlias(existing.get(record.id), record),
        );
      }
      if (toUpsert.length > 0) {
        yield* attemptWrite(() => qdrant.upsertAliases(toUpsert));
      }
      return toUpsert.length;
    });
  }

  private findStalePoints(
    limit: number,
    progress: { stalePointsScanned: number },
    shouldStop?: () => boolean,
  ): Effect.Effect<string[], unknown> {
    const { storage, qdrant } = this.deps;
    return Effect.gen(function* () {
      const staleIds: string[] = [];
      let offset: string | number | null = null;
      while (true) {
        if (shouldStop?.()) break;
        const page: Awaited<ReturnType<typeof qdrant.scrollAliasIds>> =
          yield* attempt(() => qdrant.scrollAliasIds({ offset, limit }));
        const { ids, nextOffset } = page;
        if (ids.length > 0) {
          progress.stalePointsScanned += ids.length;
          const existing = yield* attempt(() =>
            storage.getExistingAliasIds(ids),
          );
          staleIds.push(...ids.filter((id) => !existing.has(id)));
        }
        if (nextOffset === null) break;
        offset = nextOffset;
      }
      return staleIds;
    });
  }

  async status(): Promise<NamedEntityAliasesSyncStatus> {
    const [
      pendingQueueCount,
      postgresAliasCount,
      qdrantPointCount,
      backfillState,
    ] = await Promise.all([
      this.deps.storage.countQueue(),
      this.deps.storage.countAllAliases(),
      this.deps.qdrant.countPoints(),
      this.deps.storage.getBackfillState(),
    ]);

    return {
      collection: this.deps.qdrant.getCollectionName(),
      pendingQueueCount,
      postgresAliasCount,
      qdrantPointCount,
      backfillCursor: backfillState.backfillCursor,
      backfillCompletedAt: backfillState.backfillCompletedAt,
    };
  }

  private captureError(
    error: unknown,
    context: string,
    extras?: Record<string, string | number | boolean | null | undefined>,
  ): void {
    this.deps.captureBackendSentryException?.(error, {
      context,
      extras,
    });
  }
}
