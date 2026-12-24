import type { Effect } from "effect";
import type {
  XSyncAuthMode,
  XSyncImportState,
} from "@app/common/features/x-sync/types";

export interface XSyncStorageInterface {
  getConnection(userId: string): Promise<XSyncConnection | null>;
  getConnectionByXUserId(xUserId: string): Promise<XSyncConnection | null>;
  getConnectionByWebhookKey(
    webhookKey: string,
  ): Promise<XSyncConnection | null>;
  setAuthMode(params: {
    userId: string;
    authMode: XSyncAuthMode;
  }): Promise<void>;
  setOwnWebhook(params: {
    userId: string;
    webhookId: string | null;
    webhookKey: string | null;
  }): Promise<void>;
  saveConnection(params: {
    userId: string;
    xUserId: string;
    xUsername: string;
    authMode: XSyncAuthMode;
    refreshToken: string | null;
    baselineIds: XSyncConnection["baselineIds"];
    postsSinceId: string;
  }): Promise<void>;
  deleteConnection(userId: string): Promise<void>;
  claimDueConnections(batchSize: number): Promise<XSyncConnection[]>;
  claimConnection(userId: string): Promise<XSyncConnection | null>;
  /** Users whose import a stopped process left, changed since `since`. */
  listUnfinishedImportUserIds(params: {
    since: string;
  }): Effect.Effect<string[], unknown>;
  saveRefreshToken(params: {
    userId: string;
    refreshToken: string;
  }): Promise<void>;
  completeSync(params: {
    userId: string;
    postsSinceId?: string;
    folderSyncedAt?: string;
  }): Promise<void>;
  takeResyncRequest(userId: string): Promise<boolean>;
  failSync(params: { userId: string; errorMessage: string }): Promise<void>;
  turnOff(params: {
    userId: string;
    errorMessage: string;
    importState: XSyncImportState;
  }): Effect.Effect<void, unknown>;
  touchActivity(params: { userId: string; memexUse: boolean }): Promise<void>;
  setLikeSubscriptionId(params: {
    userId: string;
    subscriptionId: string | null;
  }): Promise<void>;
  listConnectionsToPause(params: {
    limit: number;
    cutoff: string;
  }): Promise<XSyncConnection[]>;
  /**
   * Gives a claim back as if the sync had not begun, unless the sync ended or
   * another process took the connection over.
   */
  releaseClaim(
    claim: Pick<
      XSyncConnection,
      "userId" | "lastAttemptAt" | "lastFolderSyncAt"
    >,
  ): Promise<void>;
  setPausedAt(params: {
    userId: string;
    pausedAt: string | null;
  }): Promise<void>;
  listPausedConnections(params: {
    limit: number;
    shouldResume: (
      activity: Pick<XSyncConnection, "pausedAt" | "lastMemexActiveAt">,
    ) => boolean;
  }): Promise<XSyncConnection[]>;
  saveImportState(params: {
    userId: string;
    importState: XSyncImportState;
  }): Promise<void>;
  findTaggedExternalIds(params: {
    tagId: string;
    since: string;
    externalIds: string[];
  }): Promise<string[]>;
  tagLibraryPosts(params: {
    userId: string;
    tagId: string;
    postIds: string[];
  }): Promise<void>;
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
