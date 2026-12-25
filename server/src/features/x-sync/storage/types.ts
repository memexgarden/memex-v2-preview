import type { Effect } from "effect";
import type {
  XSyncAuthMode,
  XSyncImportState,
} from "@app/common/features/x-sync/types";

export interface XSyncStorageInterface {
  getConnection(userId: string): Effect.Effect<XSyncConnection | null, unknown>;
  getConnectionByXUserId(
    xUserId: string,
  ): Effect.Effect<XSyncConnection | null, unknown>;
  getConnectionByWebhookKey(
    webhookKey: string,
  ): Effect.Effect<XSyncConnection | null, unknown>;
  setAuthMode(params: {
    userId: string;
    authMode: XSyncAuthMode;
  }): Effect.Effect<void, unknown>;
  setOwnWebhook(params: {
    userId: string;
    webhookId: string | null;
    webhookKey: string | null;
  }): Effect.Effect<void, unknown>;
  saveConnection(params: {
    userId: string;
    xUserId: string;
    xUsername: string;
    authMode: XSyncAuthMode;
    refreshToken: string | null;
    baselineIds: XSyncConnection["baselineIds"];
    postsSinceId: string;
  }): Effect.Effect<void, unknown>;
  deleteConnection(userId: string): Effect.Effect<void, unknown>;
  claimDueConnections(
    batchSize: number,
  ): Effect.Effect<XSyncConnection[], unknown>;
  claimConnection(
    userId: string,
  ): Effect.Effect<XSyncConnection | null, unknown>;
  /** Users whose import a stopped process left, changed since `since`. */
  listUnfinishedImportUserIds(params: {
    since: string;
  }): Effect.Effect<string[], unknown>;
  saveRefreshToken(params: {
    userId: string;
    refreshToken: string;
  }): Effect.Effect<void, unknown>;
  completeSync(params: {
    userId: string;
    postsSinceId?: string;
    folderSyncedAt?: string;
  }): Effect.Effect<void, unknown>;
  takeResyncRequest(userId: string): Effect.Effect<boolean, unknown>;
  failSync(params: {
    userId: string;
    errorMessage: string;
  }): Effect.Effect<void, unknown>;
  turnOff(params: {
    userId: string;
    errorMessage: string;
    importState: XSyncImportState;
  }): Effect.Effect<void, unknown>;
  touchActivity(params: {
    userId: string;
    memexUse: boolean;
  }): Effect.Effect<void, unknown>;
  setLikeSubscriptionId(params: {
    userId: string;
    subscriptionId: string | null;
  }): Effect.Effect<void, unknown>;
  listConnectionsToPause(params: {
    limit: number;
    cutoff: string;
  }): Effect.Effect<XSyncConnection[], unknown>;
  /**
   * Gives a claim back as if the sync had not begun, unless the sync ended or
   * another process took the connection over.
   */
  releaseClaim(
    claim: Pick<
      XSyncConnection,
      "userId" | "lastAttemptAt" | "lastFolderSyncAt"
    >,
  ): Effect.Effect<void, unknown>;
  setPausedAt(params: {
    userId: string;
    pausedAt: string | null;
    /** Also stores this day as the day of the last daily check. */
    lastDailyCheckOn?: string;
  }): Effect.Effect<void, unknown>;
  listPausedConnections(params: {
    limit: number;
    shouldResume: (
      activity: Pick<XSyncConnection, "pausedAt" | "lastMemexActiveAt">,
    ) => boolean;
  }): Effect.Effect<XSyncConnection[], unknown>;
  saveImportState(params: {
    userId: string;
    importState: XSyncImportState;
  }): Effect.Effect<void, unknown>;
  findTaggedExternalIds(params: {
    tagId: string;
    since: string;
    externalIds: string[];
  }): Effect.Effect<string[], unknown>;
  tagLibraryPosts(params: {
    userId: string;
    tagId: string;
    postIds: string[];
  }): Effect.Effect<void, unknown>;
}

export type XSyncConnection = {
  userId: string;
  xUserId: string;
  xUsername: string | null;
  authMode: XSyncAuthMode;
  refreshToken: string | null;
  enabled: boolean;
  status: ConnectionRow["status"];
  likeSubscriptionId: string | null;
  ownWebhookId: string | null;
  ownWebhookKey: string | null;
  postsSinceId: string | null;
  baselineIds: ConnectionRow["baseline_ids"];
  importState: XSyncImportState;
  connectedAt: string;
  lastMemexActiveAt: string;
  lastFolderSyncAt: string | null;
  pausedAt: string | null;
  /** The time of the last claim, which tells one claim from the next. */
  lastAttemptAt: string | null;
  lastSuccessAt: string | null;
  lastErrorMessage: string | null;
};

export type ConnectionRow = {
  user_id: string;
  x_user_id: string;
  x_username: string | null;
  auth_mode: XSyncAuthMode;
  refresh_token_ciphertext: string | null;
  refresh_token_iv: string | null;
  enabled: boolean;
  status: "connected" | "syncing" | "failed";
  like_subscription_id: string | null;
  own_webhook_id: string | null;
  own_webhook_key: string | null;
  posts_since_id: string | null;
  baseline_ids: Partial<Record<XSyncBaselineFeed, string[]>>;
  import_state: XSyncImportState;
  connected_at: string;
  last_memex_active_at: string;
  last_folder_sync_at: string | null;
  resync_requested: boolean;
  paused_at: string | null;
  last_attempt_at: string | null;
  last_success_at: string | null;
  last_error_message: string | null;
};

type XSyncBaselineFeed = "bookmark" | "like";
