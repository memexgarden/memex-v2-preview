import { Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { PrefetchedXPost } from "@app/common/features/page-interactions/handlers/types";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  X_SYNC_IMPORT_FEEDS,
  type ManageXSyncInput,
  type ManageXSyncOutput,
  type XSyncStatus,
  type XSyncInteraction,
  type SweepXSyncInput,
  type SweepXSyncOutput,
  type XSyncImportFeed,
} from "@app/common/features/x-sync/types";
import type {
  SaveXSyncBatch,
  XAuth,
  XHistoryImportRunnerServiceInterface,
  XRawRecord,
  XSyncApiServiceInterface,
  XSyncFeed,
} from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import type { UserXApiAccess } from "~/features/twitter/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
import { JOB_STOP_LIMIT, stopWithin } from "../../core/utils/stop-within";
import { describeError, snowflakeForNow } from "../utils/x-sync-items";
import { readOwnKeyAuth } from "../utils/x-like-listener";
import {
  applyKeySource,
  reconcileLikeSubscription,
} from "../utils/x-key-source";
import { failUnfinishedImports, queueImports } from "../utils/x-import-state";
import {
  recordSyncFailure,
  releaseListener,
  turnOffOnCredentialsFailure,
} from "../utils/x-sync-failure";
import { getEnabledFeeds } from "../utils/x-feed-settings";
import { getSpecialTag, saveItems } from "../utils/x-sync-items-save";
import { runImport } from "../utils/x-feed-import";
import { getImportEstimate } from "../utils/x-import-estimate";
import { claimAndSync, runClaimedSync } from "../utils/x-sync-run";
import { sweepConnections } from "../utils/x-sync-sweep";

const BASELINE_SIZE = 5;
const IMPORT_RECOVERY_PERIOD_MS = 24 * 60 * 60 * 1000;

export interface XSyncLogicDeps {
  services: {
    xSync: XSyncApiServiceInterface;
    xHistoryImportRunner: XHistoryImportRunnerServiceInterface;
    logger: LoggerServiceInterface;
  };
  storage: Pick<FunctionHandlerDeps["storage"], "user" | "pageInteractions"> & {
    xSync: XSyncStorageInterface;
  };
  // Memex's webhook, used while a connection runs on Memex's keys.
  webhookId: string;
  // Public URL of x-sync-webhook; own-key webhooks add a per-connection key.
  webhookBaseUrl: string;
  isSelfHosted: boolean;
  // Decides Memex keys versus the user's own keys; see
  // server/src/features/twitter/AGENTS.md.
  resolveXApiAccess(userId: string): Promise<UserXApiAccess>;
  getUsageBalanceMicros(userId: string): Promise<number>;
}

export class XSyncLogic extends Logic<XSyncLogicDeps, Record<string, never>> {
  constructor(deps: XSyncLogicDeps) {
    super({ deps, initialState: {} });
  }

  manage({
    input,
    userId,
    saveBatch,
  }: {
    input: ManageXSyncInput;
    userId: string | null;
    saveBatch: SaveXSyncBatch;
  }): Effect.Effect<ManageXSyncOutput, unknown> {
    if (!userId) {
      return Effect.fail(new Error("Authentication is required"));
    }
    return Effect.gen({ self: this }, function* () {
      const result = yield* this.runAction(input, userId, saveBatch);
      return {
        ...result,
        status: yield* this.getStatus(userId),
      };
    });
  }

  private runAction(
    input: ManageXSyncInput,
    userId: string,
    saveBatch: SaveXSyncBatch,
  ): Effect.Effect<Omit<ManageXSyncOutput, "status">, unknown> {
    // The status then tells the user that X sync is off and why.
    const turnOff = (error: unknown) =>
      turnOffOnCredentialsFailure(this.deps, userId, error).pipe(Effect.as({}));
    switch (input.action) {
      case "status":
        return Effect.succeed({});
      case "connect":
        return this.connectWithMemexKeys({
          userId,
          providerToken: input.providerToken,
          providerRefreshToken: input.providerRefreshToken,
        }).pipe(Effect.as({}));
      case "connect-own-keys":
        return this.connectWithOwnKeys(userId).pipe(Effect.as({}));
      case "disconnect":
        return this.disconnect(userId).pipe(Effect.as({}));
      case "activity":
        return attemptWrite(() =>
          this.deps.storage.xSync.touchActivity({ userId, memexUse: true }),
        ).pipe(Effect.as({}));
      case "interaction":
        return this.handleInteraction({
          userId,
          interaction: input.interaction,
          saveBatch,
        }).pipe(Effect.map((savedItemCount) => ({ savedItemCount })));
      case "settings-changed":
        return reconcileLikeSubscription(this.deps, userId).pipe(
          Effect.as({}),
          Effect.catch(turnOff),
        );
      case "get-import-estimate":
        return getImportEstimate(this.deps, userId).pipe(
          Effect.map((estimate) => ({ estimate })),
          Effect.catch(turnOff),
        );
      case "start-import":
        return this.startImport(userId, input.feeds).pipe(Effect.as({}));
    }
  }

  private getStatus(userId: string): Effect.Effect<XSyncStatus, unknown> {
    return attempt(() => this.deps.storage.xSync.getConnection(userId)).pipe(
      Effect.map((connection) => ({
        connected: connection != null,
        enabled: connection?.enabled ?? false,
        authMode: connection?.authMode ?? null,
        xUsername: connection?.xUsername ?? null,
        status: connection?.status ?? null,
        pausedAt: connection?.pausedAt ?? null,
        lastSuccessAt: connection?.lastSuccessAt ?? null,
        lastErrorMessage: connection?.lastErrorMessage ?? null,
        importState: connection?.importState ?? {},
        canImport: connection?.authMode === "own_keys" && connection.enabled,
      })),
    );
  }

  private assertAccountAvailable(params: {
    userId: string;
    xUserId: string;
  }): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.deps.storage.xSync.getConnectionByXUserId(params.xUserId),
    ).pipe(
      Effect.flatMap((existing) =>
        existing && existing.userId !== params.userId
          ? Effect.fail(
              new Error(
                "This X account is already connected to another Memex account",
              ),
            )
          : Effect.void,
      ),
    );
  }

  private readBaselineIds(
    auth: XAuth,
    xUserId: string,
  ): Effect.Effect<XSyncConnection["baselineIds"], unknown> {
    const page = { auth, xUserId, maxResults: BASELINE_SIZE };
    const { xSync } = this.deps.services;
    const toIds = (posts: XRawRecord[]) =>
      posts.flatMap((post) => (typeof post.id === "string" ? [post.id] : []));
    return Effect.gen(function* () {
      return {
        bookmark: toIds((yield* xSync.listBookmarks(page)).posts),
        like: toIds((yield* xSync.listLikedPosts(page)).posts),
      };
    });
  }

  private connectWithMemexKeys(params: {
    userId: string;
    providerToken: string;
    providerRefreshToken: string;
  }): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const access = yield* attempt(() =>
        this.deps.resolveXApiAccess(params.userId),
      );
      if (access.source === "own_keys") {
        // Saved own keys always win. The sign-in token is only kept so the
        // connection can move back to Memex's keys if they are removed.
        yield* this.connectWithOwnKeys(
          params.userId,
          params.providerRefreshToken,
        );
        return;
      }
      yield* this.replaceConnection({
        userId: params.userId,
        auth: { kind: "oauth2", accessToken: params.providerToken },
        authMode: "memex",
        refreshToken: params.providerRefreshToken,
      });
    });
  }

  private connectWithOwnKeys(
    userId: string,
    refreshToken: string | null = null,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const ownAuth = yield* readOwnKeyAuth(this.deps, userId);
      yield* this.replaceConnection({
        userId,
        auth: ownAuth.user,
        authMode: "own_keys",
        refreshToken,
      });
    });
  }

  private replaceConnection(params: {
    userId: string;
    auth: XAuth;
    authMode: XSyncConnection["authMode"];
    refreshToken: string | null;
  }): Effect.Effect<void, unknown> {
    const { userId, auth, authMode, refreshToken } = params;
    return Effect.gen({ self: this }, function* () {
      const account = yield* this.deps.services.xSync.getAccount(auth);
      yield* this.assertAccountAvailable({ userId, xUserId: account.id });
      yield* this.releaseExistingListener(userId);
      const baselineIds = yield* this.readBaselineIds(auth, account.id);
      yield* attemptWrite(() =>
        this.deps.storage.xSync.saveConnection({
          userId,
          xUserId: account.id,
          xUsername: account.username,
          authMode,
          refreshToken,
          baselineIds,
          postsSinceId: snowflakeForNow(),
        }),
      );
      yield* reconcileLikeSubscription(this.deps, userId);
    });
  }

  private releaseExistingListener(
    userId: string,
  ): Effect.Effect<void, unknown> {
    return attempt(() => this.deps.storage.xSync.getConnection(userId)).pipe(
      Effect.flatMap((connection) =>
        connection ? releaseListener(this.deps, connection) : Effect.void,
      ),
    );
  }

  private disconnect(userId: string): Effect.Effect<void, unknown> {
    return this.releaseExistingListener(userId).pipe(
      Effect.andThen(
        attemptWrite(() => this.deps.storage.xSync.deleteConnection(userId)),
      ),
    );
  }

  // Called around every change to the user's own X keys. Before the change
  // it removes the listener from the user's app while the old keys still
  // exist; afterwards it moves the connection onto whichever keys now apply.
  beforeOwnKeysChange(userId: string): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const connection = yield* attempt(() =>
        this.deps.storage.xSync.getConnection(userId),
      );
      if (connection?.authMode !== "own_keys") {
        return;
      }
      // Record the cleanup failure and let the key change continue.
      // Removing the keys can clear the stored listener IDs or delete
      // the connection even if resources remain on the old X app.
      yield* releaseListener(this.deps, connection).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => {
            this.deps.services.logger.warn(
              "[x-sync] Could not remove the likes listener",
              { userId, error },
            );
          }),
        ),
        Effect.catch((error) =>
          attemptWrite(() =>
            this.deps.storage.xSync.failSync({
              userId,
              errorMessage: `Could not remove the likes listener from your X app: ${describeError(error)}`,
            }),
          ),
        ),
      );
    });
  }

  afterOwnKeysChange(userId: string): Effect.Effect<void, unknown> {
    return applyKeySource(this.deps, userId).pipe(
      Effect.catch((error) => recordSyncFailure(this.deps, userId, error)),
    );
  }

  private handleInteraction({
    userId,
    interaction,
    saveBatch,
  }: {
    userId: string;
    interaction: XSyncInteraction;
    saveBatch: SaveXSyncBatch;
  }): Effect.Effect<number, unknown> {
    return Effect.gen({ self: this }, function* () {
      const { xSync } = this.deps.storage;
      yield* attemptWrite(() =>
        xSync.touchActivity({ userId, memexUse: false }),
      );
      const connection = yield* attempt(() => xSync.getConnection(userId));
      // Likes arrive through the like webhook on either key source.
      if (
        !connection?.enabled ||
        connection.pausedAt ||
        interaction === "like"
      ) {
        return 0;
      }

      const savedCount = yield* claimAndSync(this.deps, userId, (claimed) =>
        runClaimedSync(this.deps, {
          connection: claimed,
          feeds: [interaction],
          saveBatch,
        }),
      );
      return savedCount ?? 0;
    });
  }

  handleWebhookEvent(event: {
    saveBatch: SaveXSyncBatch;
    // Set when the event came through a webhook on the user's own app.
    webhookKey?: string;
    eventType?: string;
    xUserId?: string;
    likingUserId?: string;
    likedPostId?: string;
    includes?: PrefetchedXPost["includes"];
  }): Effect.Effect<void, unknown> {
    const { likedPostId, xUserId } = event;
    return Effect.gen({ self: this }, function* () {
      if (
        event.eventType !== "like.create" ||
        !xUserId ||
        !likedPostId ||
        event.likingUserId !== xUserId
      ) {
        return;
      }

      const connection = yield* attempt(() =>
        this.deps.storage.xSync.getConnectionByXUserId(xUserId),
      );
      if (!connection?.enabled || connection.pausedAt) {
        return;
      }
      const deliveredOnOwnApp = event.webhookKey != null;
      if (
        deliveredOnOwnApp !== (connection.authMode === "own_keys") ||
        (deliveredOnOwnApp && connection.ownWebhookKey !== event.webhookKey)
      ) {
        return;
      }

      yield* attemptWrite(() =>
        this.deps.storage.xSync.touchActivity({
          userId: connection.userId,
          memexUse: false,
        }),
      );
      if (
        !(yield* getEnabledFeeds(this.deps, connection.userId)).includes("like")
      ) {
        return;
      }

      const post = event.includes?.tweets?.find(
        (tweet) => tweet.id === likedPostId,
      );
      const tag = yield* getSpecialTag(this.deps, connection.userId, "like");
      yield* saveItems({
        userId: connection.userId,
        saveBatch: event.saveBatch,
        items: [
          post
            ? {
                data: {
                  type: "twitter",
                  external_id: likedPostId,
                },
                tag_ids: [tag.id],
                prefetchedXPost: {
                  data: post,
                  includes: event.includes,
                },
              }
            : {
                data: {
                  type: "twitter",
                  external_id: likedPostId,
                },
                tag_ids: [tag.id],
              },
        ],
      });
    });
  }

  sweep(
    input: SweepXSyncInput,
    saveBatch: SaveXSyncBatch,
  ): Effect.Effect<SweepXSyncOutput, unknown> {
    return this.stopInTime(sweepConnections(this.deps, input, saveBatch));
  }

  private startImport(
    userId: string,
    feeds: XSyncImportFeed[],
  ): Effect.Effect<void, unknown> {
    const { xSync } = this.deps.storage;
    return Effect.gen({ self: this }, function* () {
      const connection = yield* attempt(() => xSync.getConnection(userId));
      if (connection?.authMode !== "own_keys") {
        return yield* Effect.fail(
          new Error("Importing requires your own X API keys"),
        );
      }
      if (!connection.enabled) {
        return yield* Effect.fail(
          new Error("X sync is off. Reconnect X first"),
        );
      }
      const unknownFeed = feeds.find(
        (feed) => !X_SYNC_IMPORT_FEEDS.includes(feed),
      );
      if (unknownFeed) {
        return yield* Effect.fail(
          new Error(`Unknown X import feed: ${unknownFeed}`),
        );
      }

      yield* attemptWrite(() =>
        xSync.saveImportState({
          userId,
          importState: queueImports(connection.importState, feeds),
        }),
      );
      yield* this.deps.services.xHistoryImportRunner.trigger({ userId }).pipe(
        Effect.tapError((error) =>
          attemptWrite(async () => {
            const latest = await xSync.getConnection(userId);
            await xSync.saveImportState({
              userId,
              importState: failUnfinishedImports(
                latest?.importState ?? {},
                `The import could not start: ${describeError(error)}`,
              ),
            });
          }),
        ),
      );
    });
  }

  listUnfinishedImportUserIds(): Effect.Effect<string[], unknown> {
    return Effect.suspend(() =>
      this.deps.storage.xSync.listUnfinishedImportUserIds({
        since: new Date(Date.now() - IMPORT_RECOVERY_PERIOD_MS).toISOString(),
      }),
    );
  }

  runImport(
    input: { userId: string; resumed: boolean },
    saveBatch: SaveXSyncBatch,
  ): Effect.Effect<number, unknown> {
    return this.stopInTime(runImport(this.deps, input, saveBatch));
  }

  private stopInTime<A>(
    work: Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> {
    return stopWithin(work, {
      limit: JOB_STOP_LIMIT,
      onLimit: () =>
        this.deps.services.logger.warn(
          "[x-sync] Stopped before the last step was stored",
        ),
    });
  }
}
