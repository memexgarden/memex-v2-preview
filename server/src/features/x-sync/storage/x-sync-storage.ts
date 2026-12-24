import { Effect } from "effect";
import type {
  XSyncAuthMode,
  XSyncImportState,
} from "@app/common/features/x-sync/types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { decryptToken, encryptToken } from "../../core/utils/token-encryption";
import { findUnfinishedImportFeed } from "../utils/x-import-state";
import type { ConnectionRow, XSyncConnection } from "./types";

const TOKEN_ENCRYPTION = {
  missingKeyMessage:
    "X_SYNC_TOKEN_ENCRYPTION_KEY is required to store X refresh tokens",
};

type DbError = { message?: string };

type DbResult<T = unknown> = {
  data: T;
  error: DbError | null;
};

type QueryBuilder = PromiseLike<DbResult<unknown>> & {
  select(columns: string): QueryBuilder;
  upsert(values: unknown, options?: unknown): QueryBuilder;
  update(values: unknown): QueryBuilder;
  delete(): QueryBuilder;
  eq(column: string, value: unknown): QueryBuilder;
  neq(column: string, value: unknown): QueryBuilder;
  is(column: string, value: null): QueryBuilder;
  not(column: string, operator: string, value: unknown): QueryBuilder;
  lt(column: string, value: unknown): QueryBuilder;
  gte(column: string, value: unknown): QueryBuilder;
  in(column: string, values: unknown[]): QueryBuilder;
  order(column: string, options: { ascending: boolean }): QueryBuilder;
  limit(count: number): QueryBuilder;
  maybeSingle(): QueryBuilder;
};

type XSyncDb = {
  from(table: string): QueryBuilder;
  rpc(
    fn: string,
    args?: Record<string, unknown>,
  ): PromiseLike<DbResult<unknown>>;
};

function assertNoError(error: DbError | null, action: string): void {
  if (error) {
    throw new Error(`Failed to ${action}: ${error.message ?? "unknown"}`);
  }
}

const TABLE = "x_sync_connections";

export class XSyncStorage {
  constructor(
    private readonly deps: {
      db: BackendDatabaseClient;
      encryptionKey: string;
    },
  ) {}

  private get db(): XSyncDb {
    return this.deps.db as unknown as XSyncDb;
  }

  private async mapRow(row: ConnectionRow): Promise<XSyncConnection> {
    return {
      userId: row.user_id,
      xUserId: row.x_user_id,
      xUsername: row.x_username,
      authMode: row.auth_mode,
      refreshToken:
        row.refresh_token_ciphertext && row.refresh_token_iv
          ? await decryptToken(
              {
                ciphertext: row.refresh_token_ciphertext,
                iv: row.refresh_token_iv,
              },
              { ...TOKEN_ENCRYPTION, secret: this.deps.encryptionKey },
            )
          : null,
      enabled: row.enabled,
      status: row.status,
      likeSubscriptionId: row.like_subscription_id,
      ownWebhookId: row.own_webhook_id,
      ownWebhookKey: row.own_webhook_key,
      postsSinceId: row.posts_since_id,
      baselineIds: row.baseline_ids ?? {},
      importState: row.import_state ?? {},
      connectedAt: row.connected_at,
      lastMemexActiveAt: row.last_memex_active_at,
      lastFolderSyncAt: row.last_folder_sync_at,
      pausedAt: row.paused_at,
      lastAttemptAt: row.last_attempt_at,
      lastSuccessAt: row.last_success_at,
      lastErrorMessage: row.last_error_message,
    };
  }

  private async encryptRefreshToken(refreshToken: string | null) {
    if (!refreshToken) {
      return { refresh_token_ciphertext: null, refresh_token_iv: null };
    }

    const encrypted = await encryptToken({
      token: refreshToken,
      ...TOKEN_ENCRYPTION,
      secret: this.deps.encryptionKey,
    });
    return {
      refresh_token_ciphertext: encrypted.ciphertext,
      refresh_token_iv: encrypted.iv,
    };
  }

  async getConnection(userId: string): Promise<XSyncConnection | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .select("*")
      .eq("user_id", userId)
      .maybeSingle();
    assertNoError(error, "load X sync connection");
    return data ? this.mapRow(data as ConnectionRow) : null;
  }

  async getConnectionByXUserId(
    xUserId: string,
  ): Promise<XSyncConnection | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .select("*")
      .eq("x_user_id", xUserId)
      .maybeSingle();
    assertNoError(error, "load X sync connection");
    return data ? this.mapRow(data as ConnectionRow) : null;
  }

  async getConnectionByWebhookKey(
    webhookKey: string,
  ): Promise<XSyncConnection | null> {
    const { data, error } = await this.db
      .from(TABLE)
      .select("*")
      .eq("own_webhook_key", webhookKey)
      .maybeSingle();
    assertNoError(error, "load X sync connection");
    return data ? this.mapRow(data as ConnectionRow) : null;
  }

  async setAuthMode(params: {
    userId: string;
    authMode: XSyncAuthMode;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({ auth_mode: params.authMode })
      .eq("user_id", params.userId);
    assertNoError(error, "save X sync key source");
  }

  async setOwnWebhook(params: {
    userId: string;
    webhookId: string | null;
    webhookKey: string | null;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({
        own_webhook_id: params.webhookId,
        own_webhook_key: params.webhookKey,
      })
      .eq("user_id", params.userId);
    assertNoError(error, "save X sync webhook");
  }

  async saveConnection(params: {
    userId: string;
    xUserId: string;
    xUsername: string;
    authMode: XSyncAuthMode;
    refreshToken: string | null;
    baselineIds: XSyncConnection["baselineIds"];
    postsSinceId: string;
  }): Promise<void> {
    const now = new Date().toISOString();
    const { error } = await this.db.from(TABLE).upsert(
      {
        user_id: params.userId,
        x_user_id: params.xUserId,
        x_username: params.xUsername,
        auth_mode: params.authMode,
        ...(await this.encryptRefreshToken(params.refreshToken)),
        baseline_ids: params.baselineIds,
        posts_since_id: params.postsSinceId,
        enabled: true,
        status: "connected",
        like_subscription_id: null,
        connected_at: now,
        last_active_at: now,
        last_memex_active_at: now,
        paused_at: null,
        last_error_message: null,
        lease_expires_at: null,
      },
      { onConflict: "user_id" },
    );
    assertNoError(error, "save X sync connection");
  }

  async deleteConnection(userId: string): Promise<void> {
    const { error } = await this.db.from(TABLE).delete().eq("user_id", userId);
    assertNoError(error, "delete X sync connection");
  }

  async claimDueConnections(batchSize: number): Promise<XSyncConnection[]> {
    const { data, error } = await this.db.rpc("claim_due_x_sync_connections", {
      p_batch_size: batchSize,
    });
    assertNoError(error, "claim due X sync connections");
    return Promise.all(
      ((data as ConnectionRow[] | null) ?? []).map((row) => this.mapRow(row)),
    );
  }

  async claimConnection(userId: string): Promise<XSyncConnection | null> {
    const { data, error } = await this.db.rpc("claim_x_sync_connection", {
      p_user_id: userId,
    });
    assertNoError(error, "claim X sync connection");
    const row = (data as ConnectionRow[] | null)?.[0];
    return row ? this.mapRow(row) : null;
  }

  async releaseClaim({
    userId,
    lastAttemptAt,
    lastFolderSyncAt,
  }: Pick<
    XSyncConnection,
    "userId" | "lastAttemptAt" | "lastFolderSyncAt"
  >): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({
        status: "connected",
        lease_expires_at: null,
        // The claim set it, and with it the next sweep would wait a day.
        last_daily_check_on: null,
        last_folder_sync_at: lastFolderSyncAt,
      })
      .eq("user_id", userId)
      .eq("status", "syncing")
      .eq("last_attempt_at", lastAttemptAt);
    assertNoError(error, "release X sync claim");
  }

  listUnfinishedImportUserIds(params: {
    since: string;
  }): Effect.Effect<string[], unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { data, error } = await this.db
          .from(TABLE)
          .select("user_id, import_state")
          .eq("enabled", true)
          .neq("import_state", "{}")
          .gte("updated_at", params.since);
        assertNoError(error, "list unfinished X imports");
        const rows =
          (data as Pick<ConnectionRow, "user_id" | "import_state">[] | null) ??
          [];
        return rows
          .filter((row) => findUnfinishedImportFeed(row.import_state))
          .map((row) => row.user_id);
      },
      catch: (error) => error,
    });
  }

  async saveRefreshToken(params: {
    userId: string;
    refreshToken: string;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update(await this.encryptRefreshToken(params.refreshToken))
      .eq("user_id", params.userId);
    assertNoError(error, "save X refresh token");
  }

  async completeSync(params: {
    userId: string;
    postsSinceId?: string;
    folderSyncedAt?: string;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({
        status: "connected",
        last_success_at: new Date().toISOString(),
        last_error_message: null,
        lease_expires_at: null,
        ...(params.postsSinceId ? { posts_since_id: params.postsSinceId } : {}),
        ...(params.folderSyncedAt
          ? { last_folder_sync_at: params.folderSyncedAt }
          : {}),
      })
      .eq("user_id", params.userId)
      .eq("enabled", true);
    assertNoError(error, "complete X sync");
  }

  async takeResyncRequest(userId: string): Promise<boolean> {
    const { data, error } = await this.db
      .from(TABLE)
      .update({ resync_requested: false })
      .eq("user_id", userId)
      .eq("resync_requested", true)
      .select("user_id");
    assertNoError(error, "read X sync resync request");
    return ((data as unknown[] | null)?.length ?? 0) > 0;
  }

  async failSync(params: {
    userId: string;
    errorMessage: string;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({
        status: "failed",
        last_error_message: params.errorMessage.slice(0, 500),
        lease_expires_at: null,
      })
      .eq("user_id", params.userId)
      // The reason why X sync is off must stay readable.
      .eq("enabled", true);
    assertNoError(error, "record X sync failure");
  }

  turnOff(params: {
    userId: string;
    errorMessage: string;
    importState: XSyncImportState;
  }): Effect.Effect<void, unknown> {
    return Effect.tryPromise({
      try: async () => {
        const { error } = await this.db
          .from(TABLE)
          .update({
            enabled: false,
            status: "failed",
            last_error_message: params.errorMessage.slice(0, 500),
            lease_expires_at: null,
            import_state: params.importState,
          })
          .eq("user_id", params.userId);
        assertNoError(error, "turn off X sync");
      },
      catch: (error) => error,
    });
  }

  async touchActivity(params: {
    userId: string;
    memexUse: boolean;
  }): Promise<void> {
    const { error } = await this.db.rpc("touch_x_sync_activity", {
      p_user_id: params.userId,
      p_memex_use: params.memexUse,
    });
    assertNoError(error, "record X sync activity");
  }

  async setLikeSubscriptionId(params: {
    userId: string;
    subscriptionId: string | null;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({ like_subscription_id: params.subscriptionId })
      .eq("user_id", params.userId);
    assertNoError(error, "save X like subscription");
  }

  async listConnectionsToPause({
    limit,
    cutoff,
  }: {
    limit: number;
    cutoff: string;
  }): Promise<XSyncConnection[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .select("*")
      .eq("enabled", true)
      .is("paused_at", null)
      .lt("last_memex_active_at", cutoff)
      .limit(limit);
    assertNoError(error, "list inactive X sync connections");
    return Promise.all(
      ((data as ConnectionRow[] | null) ?? []).map((row) => this.mapRow(row)),
    );
  }

  async setPausedAt(params: {
    userId: string;
    pausedAt: string | null;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({ paused_at: params.pausedAt })
      .eq("user_id", params.userId);
    assertNoError(error, "update X sync pause state");
  }

  async listPausedConnections({
    limit,
    shouldResume,
  }: {
    limit: number;
    shouldResume: (
      activity: Pick<XSyncConnection, "pausedAt" | "lastMemexActiveAt">,
    ) => boolean;
  }): Promise<XSyncConnection[]> {
    const { data, error } = await this.db
      .from(TABLE)
      .select("*")
      .eq("enabled", true)
      .not("paused_at", "is", null)
      .order("last_memex_active_at", { ascending: false })
      .limit(limit);
    assertNoError(error, "list paused X sync connections");
    const rows = (data as ConnectionRow[] | null) ?? [];
    return Promise.all(
      rows
        .filter((row) =>
          shouldResume({
            pausedAt: row.paused_at,
            lastMemexActiveAt: row.last_memex_active_at,
          }),
        )
        .map((row) => this.mapRow(row)),
    );
  }

  async saveImportState(params: {
    userId: string;
    importState: XSyncImportState;
  }): Promise<void> {
    const { error } = await this.db
      .from(TABLE)
      .update({ import_state: params.importState })
      .eq("user_id", params.userId);
    assertNoError(error, "save X import state");
  }

  async findTaggedExternalIds(params: {
    tagId: string;
    since: string;
    externalIds: string[];
  }): Promise<string[]> {
    if (params.externalIds.length === 0) {
      return [];
    }

    const { data, error } = await this.db
      .from("user_content_entity_tags")
      .select(
        "user_content_entities!inner(content_entities!inner(external_id))",
      )
      .eq("tag_id", params.tagId)
      .gte("created_at", params.since)
      .in(
        "user_content_entities.content_entities.external_id",
        params.externalIds,
      );
    assertNoError(error, "find tagged X items");
    const rows = (data ?? []) as {
      user_content_entities: {
        content_entities: { external_id: string | null };
      };
    }[];
    return rows.flatMap((row) => {
      const externalId = row.user_content_entities.content_entities.external_id;
      return externalId ? [externalId] : [];
    });
  }

  async tagLibraryPosts(params: {
    userId: string;
    tagId: string;
    postIds: string[];
  }): Promise<void> {
    if (params.postIds.length === 0) {
      return;
    }

    const { data, error } = await this.db
      .from("user_content_entities")
      .select("id, content_entities!inner(external_id, type)")
      .eq("user_id", params.userId)
      .eq("content_entities.type", "twitter")
      .in("content_entities.external_id", params.postIds);
    assertNoError(error, "find library posts for X folder");
    const rows = (data ?? []) as { id: string }[];
    if (rows.length === 0) {
      return;
    }

    const { error: tagError } = await this.db
      .from("user_content_entity_tags")
      .upsert(
        rows.map((row) => ({
          user_library_id: row.id,
          tag_id: params.tagId,
        })),
        {
          onConflict: "user_library_id,tag_id",
          ignoreDuplicates: true,
        },
      );
    assertNoError(tagError, "tag library posts for X folder");
  }
}
