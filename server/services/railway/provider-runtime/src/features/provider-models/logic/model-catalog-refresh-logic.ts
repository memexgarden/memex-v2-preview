import { Cause, Deferred, Effect, Semaphore } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type { ProviderRuntimeLogicProps } from "../../core/types";
import { attempt } from "../../core/utils/attempt";
import type {
  AiIqCatalog,
  AiRuntimeConnection,
  AiRuntimeModel,
} from "@app/common/features/ai-runtime/types";
import { enrichModelCapabilities } from "@app/common/features/core/utils/ai/ai-model-capability-policy";
import {
  cachedModelCatalog,
  cachedModels,
  describeOpenRouterChatModels,
  parseModelPrices,
  priceAccountModels,
} from "../utils/model-catalog-policy";
import type { ModelPrice } from "../storage/provider-model-catalog-storage";

import { ModelCatalogPendingError } from "../utils/model-catalog-pending-error";
type Account = { userId: string; connectionId: string };
type ListedAccount = Account & {
  connection?: AiRuntimeConnection;
  /** OpenRouter models are looked up by ID, never listed in full. */
  modelIds?: string[];
};
type CatalogSnapshot = {
  checkedAt: string;
  models: ModelPrice[];
  capabilities: AiIqCatalog | null;
};

interface SnapshotEntry {
  checkedOn: string;
  result: Deferred.Deferred<CatalogSnapshot, unknown>;
  retryAfter?: number;
}

const SNAPSHOT_TIMEOUT_MS = 20_000;

/** Work for several callers. It continues when the caller that began it leaves. */
function startShared<A>(
  work: Effect.Effect<A, unknown>,
  result: Deferred.Deferred<A, unknown>,
): Effect.Effect<void> {
  return Effect.asVoid(Effect.forkDetach(Deferred.into(work, result)));
}

interface ModelCatalogRefreshDeps extends ProviderRuntimeLogicProps<
  "aiRuntime" | "providerModelCatalog"
> {
  /** The signal aborts when the runtime shuts down. */
  discover: (
    account: Account,
    signal: AbortSignal,
  ) => Effect.Effect<AiRuntimeModel[], unknown>;
}

/**
 * Discovers each connection's own models from its provider, with the user's
 * credential, and serves them from the connection's cache, priced and
 * classified from the shared OpenRouter and AI IQ catalogs. On an installation
 * without those catalogs the models have no price and no class. Discovery runs when
 * an account is linked, when a connection has no cached list yet, and when the
 * user asks for a refresh; never on a schedule.
 */
export class ModelCatalogRefreshLogic extends Logic<
  ModelCatalogRefreshDeps,
  Record<string, never>
> {
  private readonly abort = new AbortController();
  private readonly oneDiscovery = Semaphore.makeUnsafe(1);
  private readonly pending = new Map<
    string,
    Deferred.Deferred<void, unknown>
  >();
  private snapshot?: SnapshotEntry;
  private lastSnapshot?: CatalogSnapshot;

  constructor(deps: ModelCatalogRefreshDeps) {
    super({ deps, initialState: {} });
  }

  stop(): void {
    this.abort.abort(new Error("Provider runtime is shutting down"));
  }

  /** Waits until each discovery released its process, home and credential. */
  awaitDiscoveries(): Effect.Effect<void> {
    return Effect.suspend(() =>
      Effect.forEach(
        Array.from(this.pending.values()),
        (discovery) => Effect.exit(Deferred.await(discovery)),
        { concurrency: "unbounded", discard: true },
      ),
    );
  }

  hasActiveWork(): boolean {
    return this.pending.size > 0;
  }

  private getConnection(
    account: Account,
  ): Effect.Effect<AiRuntimeConnection, unknown> {
    return this.deps.storage.aiRuntime.getConnection(
      account.userId,
      account.connectionId,
    );
  }

  list(account: ListedAccount): Effect.Effect<AiRuntimeModel[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const connection =
        account.connection ?? (yield* this.getConnection(account));
      if (
        connection.status !== "connected" ||
        connection.userId !== account.userId ||
        connection.id !== account.connectionId
      )
        return yield* Effect.fail(
          new Error("Runtime connection is not connected"),
        );
      if (connection.provider === "openrouter") {
        if (!account.modelIds?.length) return [];
        const rows =
          yield* this.deps.storage.providerModelCatalog.listOpenRouterModelRows(
            {
              modelIds: account.modelIds,
              isAvailable: true,
              // Codex always sends tools.
              supportsTools: true,
            },
          );
        return yield* attempt(() => describeOpenRouterChatModels(rows));
      }
      const models = cachedModels(connection);
      if (models) return yield* this.enrich(models);
      const lastError = cachedModelCatalog(connection).lastError;
      if (typeof lastError === "string" && lastError)
        return yield* Effect.fail(new ModelCatalogPendingError(lastError));
      const discovery = yield* this.schedule(account);
      yield* Effect.forkDetach(
        Deferred.await(discovery).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              if (!this.abort.signal.aborted)
                console.error("Account model discovery failed", {
                  connectionId: account.connectionId,
                  error: Cause.squash(cause),
                });
            }),
          ),
        ),
      );
      return yield* Effect.fail(new ModelCatalogPendingError());
    });
  }

  /**
   * The models cached on a connection that is not connected right now, for
   * example to classify a saved model while its account needs reconnecting.
   */
  listCached(
    connection: AiRuntimeConnection,
  ): Effect.Effect<AiRuntimeModel[], unknown> {
    const models =
      connection.provider === "openrouter"
        ? undefined
        : cachedModels(connection);
    return models ? this.enrich(models) : Effect.succeed([]);
  }

  initializeConnection(account: Account): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const connection = yield* this.getConnection(account);
      if (connection.provider === "openrouter" || cachedModels(connection))
        return;
      yield* Deferred.await(yield* this.schedule(account));
    });
  }

  /** Discovers the connection's models now and returns the stored list. */
  refresh(account: Account): Effect.Effect<AiRuntimeModel[], unknown> {
    return Effect.gen({ self: this }, function* () {
      const connection = yield* this.getConnection(account);
      if (connection.status !== "connected")
        return yield* Effect.fail(
          new Error("Runtime connection is not connected"),
        );
      if (connection.provider === "openrouter")
        return yield* Effect.fail(
          new Error(
            "OpenRouter models come from the shared OpenRouter catalog",
          ),
        );
      yield* Deferred.await(yield* this.schedule(account, true));
      return yield* this.list(account);
    });
  }

  private enrich(
    models: AiRuntimeModel[],
  ): Effect.Effect<AiRuntimeModel[], unknown> {
    return this.getSnapshot().pipe(
      Effect.map((snapshot) => {
        const priced = priceAccountModels(
          models,
          snapshot.models,
          snapshot.checkedAt,
        );
        return snapshot.capabilities
          ? enrichModelCapabilities(priced, snapshot.capabilities)
          : priced;
      }),
    );
  }

  /**
   * Prices and AI IQ classifications, read again once a day. A missing catalog
   * is read again on the next call, so its first refresh shows at once.
   */
  private getSnapshot(): Effect.Effect<CatalogSnapshot, unknown> {
    // The entry and its read start together, or later callers wait forever.
    return Effect.uninterruptibleMask((restore) => {
      const checkedAt = new Date().toISOString();
      const checkedOn = checkedAt.slice(0, 10);
      const current = this.snapshot;
      if (
        current?.checkedOn === checkedOn &&
        (current.retryAfter == null || current.retryAfter > Date.now())
      )
        return restore(Deferred.await(current.result));
      const entry: SnapshotEntry = {
        checkedOn,
        result: Deferred.makeUnsafe(),
      };
      this.snapshot = entry;
      return startShared(
        this.fillSnapshot(entry, checkedAt),
        entry.result,
      ).pipe(Effect.andThen(restore(Deferred.await(entry.result))));
    });
  }

  private fillSnapshot(
    entry: SnapshotEntry,
    checkedAt: string,
  ): Effect.Effect<CatalogSnapshot, unknown> {
    return this.readSnapshot(checkedAt).pipe(
      Effect.tap((snapshot) =>
        Effect.sync(() => {
          this.lastSnapshot = snapshot;
          if (!snapshot.models.length || !snapshot.capabilities)
            entry.retryAfter = Date.now();
        }),
      ),
      Effect.catch((error) => {
        entry.retryAfter = Date.now() + 5 * 60_000;
        if (!this.abort.signal.aborted)
          console.error("Shared model catalog read failed", error);
        return this.lastSnapshot
          ? Effect.succeed(this.lastSnapshot)
          : Effect.fail(
              new ModelCatalogPendingError(
                error instanceof Error ? error.message : String(error),
              ),
            );
      }),
    );
  }

  private readSnapshot(
    checkedAt: string,
  ): Effect.Effect<CatalogSnapshot, unknown> {
    const { providerModelCatalog } = this.deps.storage;
    const signal = combineSignals(
      this.abort.signal,
      AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
    );
    return Effect.gen(function* () {
      const [rows, capabilities] = yield* Effect.all(
        [
          providerModelCatalog.listPriceRows(signal),
          providerModelCatalog.readCapabilities(signal),
        ],
        { concurrency: "unbounded" },
      );
      const models = yield* attempt(() => parseModelPrices(rows));
      return { checkedAt, models, capabilities };
    });
  }

  /**
   * Runs one discovery at a time across all connections. A forced refresh
   * joins a discovery that is already running for the same connection.
   */
  private schedule(
    account: Account,
    force = false,
  ): Effect.Effect<Deferred.Deferred<void, unknown>> {
    return Effect.uninterruptible(
      Effect.suspend(() => {
        const existing = this.pending.get(account.connectionId);
        if (existing) return Effect.succeed(existing);
        const discovery = Deferred.makeUnsafe<void, unknown>();
        this.pending.set(account.connectionId, discovery);
        return startShared(
          this.oneDiscovery
            .withPermit(this.discoverAndStore(account, force))
            .pipe(
              Effect.ensuring(
                Effect.sync(() => this.pending.delete(account.connectionId)),
              ),
            ),
          discovery,
        ).pipe(Effect.as(discovery));
      }),
    );
  }

  private discoverAndStore(
    account: Account,
    force: boolean,
  ): Effect.Effect<void, unknown> {
    const { signal } = this.abort;
    const { aiRuntime } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      const connection = yield* aiRuntime.getConnection(
        account.userId,
        account.connectionId,
      );
      if (connection.status !== "connected")
        return yield* Effect.fail(
          new Error("Runtime connection is not connected"),
        );
      if (!force && cachedModels(connection)) return;
      const previous = cachedModelCatalog(connection);
      const attemptedAt = new Date().toISOString();
      const models = yield* this.deps.discover(account, signal).pipe(
        Effect.tapError((error) =>
          // A shutdown says nothing about the account. A saved failure would
          // stop the next start from trying again.
          signal.aborted
            ? Effect.void
            : this.recordFailure({ account, previous, attemptedAt, error }),
        ),
      );
      if (signal.aborted) return yield* Effect.fail(signal.reason);
      const applied = yield* aiRuntime.replaceConnectionModelCatalog({
        ...account,
        expectedLastAttemptAt: previous.lastAttemptAt,
        catalog: {
          version: 1,
          refreshedAt: attemptedAt,
          lastAttemptAt: attemptedAt,
          lastError: null,
          refreshState: "ready",
          // Prices live in the shared catalog, not duplicated into account records.
          models: JSON.parse(JSON.stringify(models)),
        },
      });
      if (!applied)
        return yield* Effect.fail(
          new Error(
            "The connection changed during model discovery. Refresh its models again.",
          ),
        );
    });
  }

  /**
   * Keeps any cached list and records the refresh error. A regular list call
   * returns cached models when available.
   */
  private recordFailure(params: {
    account: Account;
    previous: ReturnType<typeof cachedModelCatalog>;
    attemptedAt: string;
    error: unknown;
  }): Effect.Effect<void> {
    const { account, previous, attemptedAt, error } = params;
    return this.deps.storage.aiRuntime
      .replaceConnectionModelCatalog({
        ...account,
        expectedLastAttemptAt: previous.lastAttemptAt,
        catalog: {
          ...previous,
          version: 1,
          lastAttemptAt: attemptedAt,
          lastError: error instanceof Error ? error.message : String(error),
          refreshState: "failed",
        },
      })
      .pipe(
        Effect.catch((recordError) =>
          Effect.sync(() =>
            console.error("Recording a model discovery failure failed", {
              connectionId: account.connectionId,
              error: recordError,
            }),
          ),
        ),
        Effect.asVoid,
      );
  }
}
