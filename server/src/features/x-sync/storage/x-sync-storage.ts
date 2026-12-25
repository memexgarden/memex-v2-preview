import { Effect } from "effect";
import type {
  XSyncAuthMode,
  XSyncImportState,
} from "@app/common/features/x-sync/types";
import type { BackendDatabaseClient } from "../../core/database/database";
import { attempt } from "../../core/utils/attempt";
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
  abortSignal(signal: AbortSignal): QueryBuilder;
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

  private query(
    action: string,
    run: (signal: AbortSignal) => PromiseLike<DbResult>,
  ): Effect.Effect<unknown, unknown> {
    return attempt(run).pipe(
      Effect.flatMap(({ data, error }) =>
        error
          ? Effect.fail(
              new Error(`Failed to ${action}: ${error.message ?? "unknown"}`),
            )
          : Effect.succeed(data),
      ),
    );
  }

  /** A stop ends the request of a read. */
  private read(
    action: string,
    run: () => QueryBuilder,
  ): Effect.Effect<unknown, unknown> {
    return this.query(action, (signal) => run().abortSignal(signal));
  }

  /** A stop waits for the answer of a write. */
  private write(
    action: string,
    run: () => PromiseLike<DbResult>,
  ): Effect.Effect<void, unknown> {
    return this.query(action, run).pipe(Effect.uninterruptible, Effect.asVoid);
  }

  private findConnection(
    column: string,
    value: string,
  ): Effect.Effect<XSyncConnection | null, unknown> {
    return this.read("load X sync connection", () =>
      this.db.from(TABLE).select("*").eq(column, value).maybeSingle(),
    ).pipe(
      Effect.flatMap((data) =>
        data ? this.mapRow(data as ConnectionRow) : Effect.succeed(null),
      ),
    );
  }

  private mapRows(rows: unknown): Effect.Effect<XSyncConnection[], unknown> {
    return Effect.forEach((rows as ConnectionRow[] | null) ?? [], (row) =>
      this.mapRow(row),
    );
  }

  private mapRow(row: ConnectionRow): Effect.Effect<XSyncConnection, unknown> {
    return attempt(async () => ({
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
    }));
  }

  private encryptRefreshToken(
    refreshToken: string | null,
  ): Effect.Effect<
    Pick<ConnectionRow, "refresh_token_ciphertext" | "refresh_token_iv">,
    unknown
  > {
    if (!refreshToken) {
      return Effect.succeed({
        refresh_token_ciphertext: null,
        refresh_token_iv: null,
      });
    }

    return attempt(() =>
      encryptToken({
        token: refreshToken,
        ...TOKEN_ENCRYPTION,
        secret: this.deps.encryptionKey,
      }),
    ).pipe(
      Effect.map((encrypted) => ({
        refresh_token_ciphertext: encrypted.ciphertext,
        refresh_token_iv: encrypted.iv,
      })),
    );
  }

  getConnection(
    userId: string,
  ): Effect.Effect<XSyncConnection | null, unknown> {
    return this.findConnection("user_id", userId);
  }

  getConnectionByXUserId(
    xUserId: string,
  ): Effect.Effect<XSyncConnection | null, unknown> {
    return this.findConnection("x_user_id", xUserId);
  }

  getConnectionByWebhookKey(
    webhookKey: string,
  ): Effect.Effect<XSyncConnection | null, unknown> {
    return this.findConnection("own_webhook_key", webhookKey);
  }

  setAuthMode(params: {
    userId: string;
    authMode: XSyncAuthMode;
  }): Effect.Effect<void, unknown> {
    return this.write("save X sync key source", () =>
      this.db
        .from(TABLE)
        .update({ auth_mode: params.authMode })
        .eq("user_id", params.userId),
    );
  }

  setOwnWebhook(params: {
    userId: string;
    webhookId: string | null;
    webhookKey: string | null;
  }): Effect.Effect<void, unknown> {
    return this.write("save X sync webhook", () =>
      this.db
        .from(TABLE)
        .update({
          own_webhook_id: params.webhookId,
          own_webhook_key: params.webhookKey,
        })
        .eq("user_id", params.userId),
    );
  }

  saveConnection(params: {
    userId: string;
    xUserId: string;
    xUsername: string;
    authMode: XSyncAuthMode;
    refreshToken: string | null;
    baselineIds: XSyncConnection["baselineIds"];
    postsSinceId: string;
  }): Effect.Effect<void, unknown> {
    return this.encryptRefreshToken(params.refreshToken).pipe(
      Effect.flatMap((token) =>
        this.write("save X sync connection", () => {
          const now = new Date().toISOString();
          return this.db.from(TABLE).upsert(
            {
              user_id: params.userId,
              x_user_id: params.xUserId,
              x_username: params.xUsername,
              auth_mode: params.authMode,
              ...token,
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
        }),
      ),
      Effect.uninterruptible,
    );
  }

  deleteConnection(userId: string): Effect.Effect<void, unknown> {
    return this.write("delete X sync connection", () =>
      this.db.from(TABLE).delete().eq("user_id", userId),
    );
  }

  claimDueConnections(
    batchSize: number,
  ): Effect.Effect<XSyncConnection[], unknown> {
    return this.query("claim due X sync connections", () =>
      this.db.rpc("claim_due_x_sync_connections", { p_batch_size: batchSize }),
    ).pipe(
      Effect.flatMap((rows) => this.mapRows(rows)),
      Effect.uninterruptible,
    );
  }

  claimConnection(
    userId: string,
  ): Effect.Effect<XSyncConnection | null, unknown> {
    return this.query("claim X sync connection", () =>
      this.db.rpc("claim_x_sync_connection", { p_user_id: userId }),
    ).pipe(
      Effect.flatMap((rows) => this.mapRows(rows)),
      Effect.map(([claimed]) => claimed ?? null),
      Effect.uninterruptible,
    );
  }

  releaseClaim({
    userId,
    lastAttemptAt,
    lastFolderSyncAt,
  }: Pick<
    XSyncConnection,
    "userId" | "lastAttemptAt" | "lastFolderSyncAt"
  >): Effect.Effect<void, unknown> {
    return this.write("release X sync claim", () =>
      this.db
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
        .eq("last_attempt_at", lastAttemptAt),
    );
  }

  listUnfinishedImportUserIds(params: {
    since: string;
  }): Effect.Effect<string[], unknown> {
    return this.read("list unfinished X imports", () =>
      this.db
        .from(TABLE)
        .select("user_id, import_state")
        .eq("enabled", true)
        .neq("import_state", "{}")
        .gte("updated_at", params.since),
    ).pipe(
      Effect.map((data) =>
        (
          (data as Pick<ConnectionRow, "user_id" | "import_state">[] | null) ??
          []
        )
          .filter((row) => findUnfinishedImportFeed(row.import_state))
          .map((row) => row.user_id),
      ),
    );
  }

  saveRefreshToken(params: {
    userId: string;
    refreshToken: string;
  }): Effect.Effect<void, unknown> {
    return this.encryptRefreshToken(params.refreshToken).pipe(
      Effect.flatMap((token) =>
        this.write("save X refresh token", () =>
          this.db.from(TABLE).update(token).eq("user_id", params.userId),
        ),
      ),
      Effect.uninterruptible,
    );
  }

  completeSync(params: {
    userId: string;
    postsSinceId?: string;
    folderSyncedAt?: string;
  }): Effect.Effect<void, unknown> {
    return this.write("complete X sync", () =>
      this.db
        .from(TABLE)
        .update({
          status: "connected",
          last_success_at: new Date().toISOString(),
          last_error_message: null,
          lease_expires_at: null,
          ...(params.postsSinceId
            ? { posts_since_id: params.postsSinceId }
            : {}),
          ...(params.folderSyncedAt
            ? { last_folder_sync_at: params.folderSyncedAt }
            : {}),
        })
        .eq("user_id", params.userId)
        .eq("enabled", true),
    );
  }

  takeResyncRequest(userId: string): Effect.Effect<boolean, unknown> {
    return this.query("read X sync resync request", () =>
      this.db
        .from(TABLE)
        .update({ resync_requested: false })
        .eq("user_id", userId)
        .eq("resync_requested", true)
        .select("user_id"),
    ).pipe(
      Effect.map((rows) => ((rows as unknown[] | null)?.length ?? 0) > 0),
      Effect.uninterruptible,
    );
  }

  failSync(params: {
    userId: string;
    errorMessage: string;
  }): Effect.Effect<void, unknown> {
    return this.write("record X sync failure", () =>
      this.db
        .from(TABLE)
        .update({
          status: "failed",
          last_error_message: params.errorMessage.slice(0, 500),
          lease_expires_at: null,
        })
        .eq("user_id", params.userId)
        // The reason why X sync is off must stay readable.
        .eq("enabled", true),
    );
  }

  turnOff(params: {
    userId: string;
    errorMessage: string;
    importState: XSyncImportState;
  }): Effect.Effect<void, unknown> {
    return this.write("turn off X sync", () =>
      this.db
        .from(TABLE)
        .update({
          enabled: false,
          status: "failed",
          last_error_message: params.errorMessage.slice(0, 500),
          lease_expires_at: null,
          import_state: params.importState,
        })
        .eq("user_id", params.userId),
    );
  }

  touchActivity(params: {
    userId: string;
    memexUse: boolean;
  }): Effect.Effect<void, unknown> {
    return this.write("record X sync activity", () =>
      this.db.rpc("touch_x_sync_activity", {
        p_user_id: params.userId,
        p_memex_use: params.memexUse,
      }),
    );
  }

  setLikeSubscriptionId(params: {
    userId: string;
    subscriptionId: string | null;
  }): Effect.Effect<void, unknown> {
    return this.write("save X like subscription", () =>
      this.db
        .from(TABLE)
        .update({ like_subscription_id: params.subscriptionId })
        .eq("user_id", params.userId),
    );
  }

  listConnectionsToPause({
    limit,
    cutoff,
  }: {
    limit: number;
    cutoff: string;
  }): Effect.Effect<XSyncConnection[], unknown> {
    return this.read("list inactive X sync connections", () =>
      this.db
        .from(TABLE)
        .select("*")
        .eq("enabled", true)
        .is("paused_at", null)
        .lt("last_memex_active_at", cutoff)
        .limit(limit),
    ).pipe(Effect.flatMap((rows) => this.mapRows(rows)));
  }

  setPausedAt(params: {
    userId: string;
    pausedAt: string | null;
  }): Effect.Effect<void, unknown> {
    return this.write("update X sync pause state", () =>
      this.db
        .from(TABLE)
        .update({
          paused_at: params.pausedAt,
          // A resume syncs at once. Without the check of today, the same
          // sweep would claim the connection as due and pay X again.
          ...(params.pausedAt === null
            ? { last_daily_check_on: new Date().toISOString().slice(0, 10) }
            : {}),
        })
        .eq("user_id", params.userId),
    );
  }

  listPausedConnections({
    limit,
    shouldResume,
  }: {
    limit: number;
    shouldResume: (
      activity: Pick<XSyncConnection, "pausedAt" | "lastMemexActiveAt">,
    ) => boolean;
  }): Effect.Effect<XSyncConnection[], unknown> {
    return this.read("list paused X sync connections", () =>
      this.db
        .from(TABLE)
        .select("*")
        .eq("enabled", true)
        .not("paused_at", "is", null)
        .order("last_memex_active_at", { ascending: false })
        .limit(limit),
    ).pipe(
      Effect.flatMap((rows) =>
        this.mapRows(
          (rows as ConnectionRow[] | null)?.filter((row) =>
            shouldResume({
              pausedAt: row.paused_at,
              lastMemexActiveAt: row.last_memex_active_at,
            }),
          ),
        ),
      ),
    );
  }

  saveImportState(params: {
    userId: string;
    importState: XSyncImportState;
  }): Effect.Effect<void, unknown> {
    return this.write("save X import state", () =>
      this.db
        .from(TABLE)
        .update({ import_state: params.importState })
        .eq("user_id", params.userId),
    );
  }

  findTaggedExternalIds(params: {
    tagId: string;
    since: string;
    externalIds: string[];
  }): Effect.Effect<string[], unknown> {
    if (params.externalIds.length === 0) {
      return Effect.succeed([]);
    }

    return this.read("find tagged X items", () =>
      this.db
        .from("user_content_entity_tags")
        .select(
          "user_content_entities!inner(content_entities!inner(external_id))",
        )
        .eq("tag_id", params.tagId)
        .gte("created_at", params.since)
        .in(
          "user_content_entities.content_entities.external_id",
          params.externalIds,
        ),
    ).pipe(
      Effect.map((data) => {
        const rows = (data ?? []) as {
          user_content_entities: {
            content_entities: { external_id: string | null };
          };
        }[];
        return rows.flatMap((row) => {
          const externalId =
            row.user_content_entities.content_entities.external_id;
          return externalId ? [externalId] : [];
        });
      }),
    );
  }

  tagLibraryPosts(params: {
    userId: string;
    tagId: string;
    postIds: string[];
  }): Effect.Effect<void, unknown> {
    if (params.postIds.length === 0) {
      return Effect.void;
    }

    return Effect.gen({ self: this }, function* () {
      const data = yield* this.read("find library posts for X folder", () =>
        this.db
          .from("user_content_entities")
          .select("id, content_entities!inner(external_id, type)")
          .eq("user_id", params.userId)
          .eq("content_entities.type", "twitter")
          .in("content_entities.external_id", params.postIds),
      );
      const rows = (data ?? []) as { id: string }[];
      if (rows.length === 0) {
        return;
      }

      yield* this.write("tag library posts for X folder", () =>
        this.db.from("user_content_entity_tags").upsert(
          rows.map((row) => ({
            user_library_id: row.id,
            tag_id: params.tagId,
          })),
          {
            onConflict: "user_library_id,tag_id",
            ignoreDuplicates: true,
          },
        ),
      );
    });
  }
}
