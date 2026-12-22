import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { PrefetchedXPost } from "@app/common/features/page-interactions/cloud-functions/types";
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
  type RunXSyncImportStepOutput,
} from "@app/common/features/x-sync/types";
import type {
  SaveXSyncBatch,
  XAuth,
  XRawRecord,
  XSyncApiServiceInterface,
  XSyncFeed,
} from "../types";
import type { XSyncStorageInterface, XSyncConnection } from "../storage/types";
import type { UserXApiAccess } from "~/features/twitter/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import {
  describeError,
  snowflakeForNow,
  toOwnKeyAuth,
} from "../utils/x-sync-items";
import {
  applyKeySource,
  reconcileLikeSubscription,
} from "../utils/x-key-source";
import {
  deleteLikeSubscription,
  releaseLikeListener,
} from "../utils/x-like-listener";
import { getEnabledFeeds } from "../utils/x-feed-settings";
import { getSpecialTag, saveItems } from "../utils/x-sync-items-save";
import { runImportForConnection } from "../utils/x-feed-import";
import { getImportEstimate } from "../utils/x-import-estimate";
import { runClaimedSync } from "../utils/x-sync-run";

const BASELINE_SIZE = 5;
const INACTIVITY_PERIOD_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_SWEEP_BATCH_SIZE = 10;
const MAX_SWEEP_BATCH_SIZE = 50;

export interface XSyncLogicDeps {
  services: {
    xSync: XSyncApiServiceInterface;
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

  async manage({
    input,
    userId,
    saveBatch,
  }: {
    input: ManageXSyncInput;
    userId: string | null;
    saveBatch: SaveXSyncBatch;
  }): Promise<ManageXSyncOutput> {
    if (!userId) {
      throw new Error("Authentication is required");
    }
    switch (input.action) {
      case "status":
        return { status: await this.getStatus(userId) };
      case "connect":
        await this.connectWithMemexKeys({
          userId,
          providerToken: input.providerToken,
          providerRefreshToken: input.providerRefreshToken,
        });
        return { status: await this.getStatus(userId) };
      case "connect-own-keys":
        await this.connectWithOwnKeys(userId);
        return { status: await this.getStatus(userId) };
      case "disconnect":
        await this.disconnect(userId);
        return { status: await this.getStatus(userId) };
      case "activity":
        await this.deps.storage.xSync.touchActivity({
          userId,
          memexUse: true,
        });
        return { status: await this.getStatus(userId) };
      case "interaction":
        return {
          status: await this.getStatus(userId),
          savedItemCount: await this.handleInteraction({
            userId,
            interaction: input.interaction,
            saveBatch,
          }),
        };
      case "settings-changed":
        await reconcileLikeSubscription(this.deps, userId);
        return { status: await this.getStatus(userId) };
      case "get-import-estimate":
        return {
          status: await this.getStatus(userId),
          estimate: await getImportEstimate(this.deps, userId),
        };
      case "start-import":
        await this.startImport(userId, input.feeds);
        return { status: await this.getStatus(userId) };
    }
  }

  private async getStatus(userId: string): Promise<XSyncStatus> {
    const connection = await this.deps.storage.xSync.getConnection(userId);
    return {
      connected: connection != null,
      authMode: connection?.authMode ?? null,
      xUsername: connection?.xUsername ?? null,
      status: connection?.status ?? null,
      pausedAt: connection?.pausedAt ?? null,
      lastSuccessAt: connection?.lastSuccessAt ?? null,
      lastErrorMessage: connection?.lastErrorMessage ?? null,
      importState: connection?.importState ?? {},
      canImport: connection?.authMode === "own_keys",
    };
  }

  private async assertAccountAvailable(params: {
    userId: string;
    xUserId: string;
  }): Promise<void> {
    const existing = await this.deps.storage.xSync.getConnectionByXUserId(
      params.xUserId,
    );
    if (existing && existing.userId !== params.userId) {
      throw new Error(
        "This X account is already connected to another Memex account",
      );
    }
  }

  private async readBaselineIds(
    auth: XAuth,
    xUserId: string,
  ): Promise<XSyncConnection["baselineIds"]> {
    const page = { auth, xUserId, maxResults: BASELINE_SIZE };
    const toIds = (posts: XRawRecord[]) =>
      posts.flatMap((post) => (typeof post.id === "string" ? [post.id] : []));
    return {
      bookmark: toIds(
        (await this.deps.services.xSync.listBookmarks(page)).posts,
      ),
      like: toIds((await this.deps.services.xSync.listLikedPosts(page)).posts),
    };
  }

  private async connectWithMemexKeys(params: {
    userId: string;
    providerToken: string;
    providerRefreshToken: string;
  }): Promise<void> {
    const access = await this.deps.resolveXApiAccess(params.userId);
    if (access.source === "own_keys") {
      // Saved own keys always win. The sign-in token is only kept so the
      // connection can move back to Memex's keys if they are removed.
      await this.connectWithOwnKeys(params.userId, params.providerRefreshToken);
      return;
    }

    const auth: XAuth = {
      kind: "oauth2",
      accessToken: params.providerToken,
    };
    const account = await this.deps.services.xSync.getAccount(auth);
    await this.assertAccountAvailable({
      userId: params.userId,
      xUserId: account.id,
    });
    await this.replaceConnection({
      userId: params.userId,
      auth,
      xUserId: account.id,
      xUsername: account.username,
      authMode: "memex",
      refreshToken: params.providerRefreshToken,
    });
    await reconcileLikeSubscription(this.deps, params.userId);
  }

  private async connectWithOwnKeys(
    userId: string,
    refreshToken: string | null = null,
  ): Promise<void> {
    const ownAuth = toOwnKeyAuth(await this.deps.resolveXApiAccess(userId));
    const account = await this.deps.services.xSync.getAccount(ownAuth.user);
    await this.assertAccountAvailable({ userId, xUserId: account.id });
    await this.replaceConnection({
      userId,
      auth: ownAuth.user,
      xUserId: account.id,
      xUsername: account.username,
      authMode: "own_keys",
      refreshToken,
    });
    await reconcileLikeSubscription(this.deps, userId);
  }

  private async replaceConnection(params: {
    userId: string;
    auth: XAuth;
    xUserId: string;
    xUsername: string;
    authMode: XSyncConnection["authMode"];
    refreshToken: string | null;
  }): Promise<void> {
    const existing = await this.deps.storage.xSync.getConnection(params.userId);
    if (existing) {
      await releaseLikeListener(this.deps, existing);
    }

    await this.deps.storage.xSync.saveConnection({
      userId: params.userId,
      xUserId: params.xUserId,
      xUsername: params.xUsername,
      authMode: params.authMode,
      refreshToken: params.refreshToken,
      baselineIds: await this.readBaselineIds(params.auth, params.xUserId),
      postsSinceId: snowflakeForNow(),
    });
  }

  private async disconnect(userId: string): Promise<void> {
    const connection = await this.deps.storage.xSync.getConnection(userId);
    if (connection) {
      await releaseLikeListener(this.deps, connection);
    }
    await this.deps.storage.xSync.deleteConnection(userId);
  }

  // Called around every change to the user's own X keys. Before the change
  // it removes the listener from the user's app while the old keys still
  // exist; afterwards it moves the connection onto whichever keys now apply.
  async beforeOwnKeysChange(userId: string): Promise<void> {
    const connection = await this.deps.storage.xSync.getConnection(userId);
    if (connection?.authMode !== "own_keys") {
      return;
    }
    try {
      await releaseLikeListener(this.deps, connection);
    } catch (error) {
      // Record the cleanup failure and let the key change continue.
      // Removing the keys can clear the stored listener IDs or delete
      // the connection even if resources remain on the old X app.
      await this.deps.storage.xSync.failSync({
        userId,
        errorMessage: `Could not remove the likes listener from your X app: ${describeError(error)}`,
      });
    }
  }

  async afterOwnKeysChange(userId: string): Promise<void> {
    try {
      await applyKeySource(this.deps, userId);
    } catch (error) {
      await this.deps.storage.xSync.failSync({
        userId,
        errorMessage: describeError(error),
      });
    }
  }

  private async handleInteraction({
    userId,
    interaction,
    saveBatch,
  }: {
    userId: string;
    interaction: XSyncInteraction;
    saveBatch: SaveXSyncBatch;
  }): Promise<number> {
    await this.deps.storage.xSync.touchActivity({ userId, memexUse: false });
    const connection = await this.deps.storage.xSync.getConnection(userId);
    if (!connection || connection.pausedAt) {
      return 0;
    }

    // Likes arrive through the like webhook on either key source.
    if (interaction === "like") {
      return 0;
    }

    const feeds: XSyncFeed[] =
      interaction === "bookmark" ? ["bookmark"] : ["retweet"];
    const claimed = await this.deps.storage.xSync.claimConnection(userId);
    return claimed
      ? runClaimedSync(this.deps, { connection: claimed, feeds, saveBatch })
      : 0;
  }

  private async allFeedsForConnection(
    connection: XSyncConnection,
  ): Promise<XSyncFeed[]> {
    const enabled = await getEnabledFeeds(this.deps, connection.userId);
    return enabled.filter((feed) => {
      if (feed === "like") {
        // Likes arrive by webhook; a read only runs to catch up after
        // a pause.
        return false;
      }
      if (feed === "following" || feed === "follower") {
        return (
          connection.authMode === "own_keys" &&
          connection.importState[feed]?.status === "completed"
        );
      }
      return true;
    });
  }

  async handleWebhookEvent(event: {
    saveBatch: SaveXSyncBatch;
    // Set when the event came through a webhook on the user's own app.
    webhookKey?: string;
    eventType?: string;
    xUserId?: string;
    likingUserId?: string;
    likedPostId?: string;
    includes?: PrefetchedXPost["includes"];
  }): Promise<void> {
    if (
      event.eventType !== "like.create" ||
      !event.xUserId ||
      !event.likedPostId ||
      event.likingUserId !== event.xUserId
    ) {
      return;
    }

    const connection = await this.deps.storage.xSync.getConnectionByXUserId(
      event.xUserId,
    );
    if (!connection || connection.pausedAt) {
      return;
    }
    const deliveredOnOwnApp = event.webhookKey != null;
    if (
      deliveredOnOwnApp !== (connection.authMode === "own_keys") ||
      (deliveredOnOwnApp && connection.ownWebhookKey !== event.webhookKey)
    ) {
      return;
    }

    await this.deps.storage.xSync.touchActivity({
      userId: connection.userId,
      memexUse: false,
    });
    if (
      !(await getEnabledFeeds(this.deps, connection.userId)).includes("like")
    ) {
      return;
    }

    const post = event.includes?.tweets?.find(
      (tweet) => tweet.id === event.likedPostId,
    );
    const tag = await getSpecialTag(this.deps, connection.userId, "like");
    await saveItems({
      userId: connection.userId,
      saveBatch: event.saveBatch,
      items: [
        post
          ? {
              data: {
                type: "twitter",
                external_id: event.likedPostId,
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
                external_id: event.likedPostId,
              },
              tag_ids: [tag.id],
            },
      ],
    });
  }

  async sweep(
    input: SweepXSyncInput,
    saveBatch: SaveXSyncBatch,
  ): Promise<SweepXSyncOutput> {
    const batchSize = Math.min(
      Math.max(Math.trunc(input.batchSize ?? DEFAULT_SWEEP_BATCH_SIZE), 1),
      MAX_SWEEP_BATCH_SIZE,
    );
    const output: SweepXSyncOutput = {
      processedUserCount: 0,
      failedUserCount: 0,
      pausedUserCount: 0,
      savedItemCount: 0,
    };

    for (const connection of await this.deps.storage.xSync.listConnectionsToPause(
      {
        limit: batchSize,
        cutoff: new Date(Date.now() - INACTIVITY_PERIOD_MS).toISOString(),
      },
    )) {
      await this.pause(connection);
      output.pausedUserCount += 1;
    }
    for (const connection of await this.deps.storage.xSync.listPausedConnections(
      {
        limit: batchSize,
        shouldResume: ({ pausedAt, lastMemexActiveAt }) =>
          !!pausedAt && lastMemexActiveAt > pausedAt,
      },
    )) {
      await this.resume({ connection, output, saveBatch });
    }

    const claimed =
      await this.deps.storage.xSync.claimDueConnections(batchSize);
    for (const connection of claimed) {
      try {
        output.savedItemCount += await runClaimedSync(this.deps, {
          connection,
          feeds: await this.allFeedsForConnection(connection),
          saveBatch,
        });
        output.processedUserCount += 1;
      } catch (error) {
        output.failedUserCount += 1;
        this.deps.services.logger.warn("[x-sync] Sync failed", {
          userId: connection.userId,
          error,
        });
      }
    }

    return output;
  }

  private async pause(connection: XSyncConnection): Promise<void> {
    await deleteLikeSubscription(this.deps, connection);
    await this.deps.storage.xSync.setPaused({
      userId: connection.userId,
      paused: true,
    });
  }

  private async resume({
    connection,
    output,
    saveBatch,
  }: {
    connection: XSyncConnection;
    output: SweepXSyncOutput;
    saveBatch: SaveXSyncBatch;
  }): Promise<void> {
    await this.deps.storage.xSync.setPaused({
      userId: connection.userId,
      paused: false,
    });
    const claimed = await this.deps.storage.xSync.claimConnection(
      connection.userId,
    );
    if (!claimed) {
      return;
    }

    try {
      // Likes missed during the pause are read once, then the webhook
      // takes over again.
      const feeds = await this.allFeedsForConnection(claimed);
      const catchUpFeeds = (
        await getEnabledFeeds(this.deps, connection.userId)
      ).includes("like")
        ? [...new Set<XSyncFeed>([...feeds, "like"])]
        : feeds;
      output.savedItemCount += await runClaimedSync(this.deps, {
        connection: claimed,
        feeds: catchUpFeeds,
        saveBatch,
      });
      await reconcileLikeSubscription(this.deps, connection.userId);
      output.processedUserCount += 1;
    } catch (error) {
      output.failedUserCount += 1;
      this.deps.services.logger.warn("[x-sync] Resume failed", {
        userId: connection.userId,
        error,
      });
    }
  }

  private async startImport(
    userId: string,
    feeds: XSyncImportFeed[],
  ): Promise<void> {
    const connection = await this.deps.storage.xSync.getConnection(userId);
    if (connection?.authMode !== "own_keys") {
      throw new Error("Importing requires your own X API keys");
    }

    const importState = { ...connection.importState };
    for (const feed of feeds) {
      if (!X_SYNC_IMPORT_FEEDS.includes(feed)) {
        throw new Error(`Unknown X import feed: ${feed}`);
      }
      importState[feed] = { status: "queued", processedCount: 0 };
    }
    await this.deps.storage.xSync.saveImportState({ userId, importState });
  }

  async runImportStep(
    saveBatch: SaveXSyncBatch,
  ): Promise<RunXSyncImportStepOutput> {
    const [connection] = await this.deps.storage.xSync.claimImports(1);
    if (!connection) {
      return { claimed: false, processedCount: 0 };
    }

    return {
      claimed: true,
      processedCount: await runImportForConnection(
        this.deps,
        connection,
        saveBatch,
      ),
    };
  }
}
