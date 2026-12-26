import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createEmptyXDeveloperCredentials } from "@app/common/features/core/utils/social-media/x-developer-credentials";
import type { PrefetchedXProfile } from "@app/common/features/page-interactions/handlers/types";
import { Effect } from "effect";
import type { PoolClient } from "pg";
import { afterEach, beforeEach, vi } from "vitest";
import { pointBackendCodeAtNamespace } from "../../auto-tagging/testing/test-ai-prompt-rules";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { setupDatabaseDeps } from "../../core/live/setup-deps";
import type { createTestBackend, TestBackend } from "../../core/tests/api";
import { createDatabase } from "../../core/tests/index";
import { createStopPoint, describeRequest } from "../../core/tests/stop-point";
import { createTestBackendServices } from "../../core/tests/test-services";
import { attempt } from "../../core/utils/attempt";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { decryptToken, encryptToken } from "../../core/utils/token-encryption";
import {
  createRecordedDeps,
  type RecordedCall,
} from "../../social-content/utils/test-recorded-deps";
import { XSyncLogic, type XSyncLogicDeps } from "../logic/x-sync-logic";
import type { ConnectionRow } from "../storage/types";
import type { SaveXSyncBatch, XRawRecord } from "../types";

const DAY_MS = 24 * 60 * 60 * 1000;
const TOKEN_ENCRYPTION = {
  secret: "x-sync-test-encryption-key",
  missingKeyMessage: "The test key is missing",
};
// The name in background-workers/workers/runners/x-sync-sweep.ts.
const SWEEP_LOCK = "memex-background-worker:x-sync-sweep";
const CAPTURES = resolve(__dirname, "../../twitter/testing/captures");

let backend: TestBackend;
let testId = "";

/**
 * Connects each test of the file to the isolated backend and stops the clock at
 * the present time, because the claim functions of the database use its own
 * clock. A sweep claims the rows of all readers, so one X sync test runs at a
 * time. The lock is the one of the sweep worker, which then
 * skips its run.
 *
 * Each test file gives `createTestBackend` itself, because `run-tests.mjs`
 * looks for that name in a test file to know that the file needs a backend.
 */
export function setupXSyncTests(createBackend: typeof createTestBackend) {
  let lockDatabase: ReturnType<typeof createDatabase>;
  let lock: PoolClient;

  beforeEach(async () => {
    backend = await createBackend();
    pointBackendCodeAtNamespace(backend);
    vi.stubEnv("X_SYNC_TOKEN_ENCRYPTION_KEY", TOKEN_ENCRYPTION.secret);
    vi.stubEnv("OPENROUTER_KEY_ENCRYPTION_KEY", TOKEN_ENCRYPTION.secret);
    lockDatabase = createDatabase(backend.stack);
    lock = await lockDatabase.connect();
    await lock.query("select pg_advisory_lock(hashtext($1))", [SWEEP_LOCK]);
    testId = randomUUID().slice(0, 8);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
  }, 60_000);

  afterEach(async () => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    try {
      await backend.close();
    } finally {
      // The end of the session releases the lock.
      lock.release(true);
      await lockDatabase.end();
    }
  }, 60_000);
}

export const query = async <Row extends object>(
  sql: string,
  values: unknown[] = [],
) => (await backend.db.query<Row>(sql, values)).rows;

/** The time of the stopped clock, or a time before it. */
export const daysAgo = (days: number, offsetMs = 0) =>
  new Date(Date.now() - days * DAY_MS + offsetMs).toISOString();
export const now = () => daysAgo(0);

/** Saved content is shared by its X ID, so each test has IDs of its own. */
export const xId = (name: string) => `${name}_${testId}`;
const nameOf = (id: string) => id.replace(`_${testId}`, "");

const captured = <Body>(file: string): Body =>
  JSON.parse(
    JSON.parse(readFileSync(`${CAPTURES}/${file}`, "utf8")).outcome.body,
  );
const capturedPost = captured<{
  data: XRawRecord;
  includes: { users: XRawRecord[] };
}>("x-api-post-1254848053070135297.json");
const capturedUser = captured<{ data: PrefetchedXProfile }>(
  "x-api-user-NASA.json",
).data;

/** The captured post of NASA without its links, with an ID of this test. */
export const post = (name: string): XRawRecord => ({
  id: xId(name),
  author_id: capturedPost.data.author_id,
  created_at: capturedPost.data.created_at,
  text: capturedPost.data.text,
});
export const author = capturedPost.includes.users[0]!;
export const postPage = (...posts: unknown[]) => ({
  posts,
  includes: { users: [author] },
});
/** The captured profile of NASA with a handle of this test. */
export const profile = (name: string): PrefetchedXProfile => ({
  id: capturedUser.id,
  name: capturedUser.name,
  username: xId(name),
});

export const OWN_KEYS = {
  apiKey: "key",
  apiKeySecret: "key-secret",
  accessToken: "token",
  accessTokenSecret: "token-secret",
};
/** What X returns for the keys above, which readers save without a token. */
export const OWN_BEARER_TOKEN = "own-bearer";

const createContext = (options: { fetch?: typeof fetch } = {}) =>
  setupDatabaseDeps({ services: createTestBackendServices(), ...options });

const saveOwnKeys = (userId: string) =>
  createContext().storage.twitterCredentials.saveCredentials({
    userId,
    credentials: { ...createEmptyXDeveloperCredentials(), ...OWN_KEYS },
  });

type StoredConnection = ConnectionRow & {
  last_active_at: string;
  last_daily_check_on: string | null;
  lease_expires_at: string | null;
  updated_at: string;
};
export type ConnectionSeed = Partial<StoredConnection> & {
  /** Stored encrypted. */
  refreshToken?: string | null;
};

/** The columns of a connection, read without the Storage of X sync. */
export async function readConnection(userId: string) {
  const [row] = await query<StoredConnection>(
    "select * from public.x_sync_connections where user_id = $1",
    [userId],
  );
  if (!row) {
    return null;
  }
  const { refresh_token_ciphertext, refresh_token_iv, ...columns } = row;
  return {
    ...(JSON.parse(JSON.stringify(columns)) as typeof columns),
    refreshToken:
      refresh_token_ciphertext && refresh_token_iv
        ? await decryptToken(
            { ciphertext: refresh_token_ciphertext, iv: refresh_token_iv },
            TOKEN_ENCRYPTION,
          )
        : null,
  };
}

/** Replaces the connection row of a reader. */
export async function seedConnection(
  userId: string,
  { refreshToken = "refresh-1", ...columns }: ConnectionSeed,
) {
  const token = refreshToken
    ? await encryptToken({ token: refreshToken, ...TOKEN_ENCRYPTION })
    : null;
  const row = {
    user_id: userId,
    x_user_id: `x-${userId}`,
    x_username: "reader_x",
    auth_mode: "memex",
    refresh_token_ciphertext: token?.ciphertext ?? null,
    refresh_token_iv: token?.iv ?? null,
    posts_since_id: "100",
    connected_at: daysAgo(28),
    last_active_at: daysAgo(0.1),
    last_memex_active_at: daysAgo(1),
    last_folder_sync_at: daysAgo(1),
    ...columns,
  };
  const names = Object.keys(row);
  await query("delete from public.x_sync_connections where user_id = $1", [
    userId,
  ]);
  await query(
    `insert into public.x_sync_connections (${names.join(", ")})
     values (${names.map((_name, index) => `$${index + 1}`).join(", ")})`,
    Object.values(row),
  );
}

/** A new account with the feeds that are on and, if given, a connection and keys. */
export async function createXSyncReader({
  connection,
  enabled = [],
  hasOwnKeys = false,
}: {
  connection?: ConnectionSeed;
  enabled?: string[];
  hasOwnKeys?: boolean;
} = {}) {
  const { id: userId } = await backend.createUser();
  await query(
    `update public.user_profiles
        set settings = settings || jsonb_build_object('xIntegration', $2::jsonb)
      where id = $1`,
    [userId, JSON.stringify({ enabled: true, enabledSaveTypes: enabled })],
  );
  if (connection) {
    await seedConnection(userId, connection);
  }
  if (hasOwnKeys) {
    await saveOwnKeys(userId);
  }
  return {
    userId,
    xUserId: connection?.x_user_id ?? `x-${userId}`,
    connection: () => readConnection(userId),
    replaceRefreshToken: async (token: string) => {
      const { ciphertext, iv } = await encryptToken({
        token,
        ...TOKEN_ENCRYPTION,
      });
      await query(
        `update public.x_sync_connections
            set refresh_token_ciphertext = $2, refresh_token_iv = $3
          where user_id = $1`,
        [userId, ciphertext, iv],
      );
    },
    /** The saved items as "<X ID> <tags>", in the order of the IDs. */
    library: async () =>
      (
        await query<{ external_id: string; tags: string[] }>(
          `select content.external_id,
                  array_remove(array_agg(coalesce(tag.special_type, tag.name)
                    order by coalesce(tag.special_type, tag.name)), null) as tags
             from public.user_content_entities entry
             join public.content_entities content on content.id = entry.content_id
             left join public.user_content_entity_tags link
               on link.user_library_id = entry.id
             left join public.user_tags tag on tag.id = link.tag_id
            where entry.user_id = $1
            group by content.external_id
            order by content.external_id`,
          [userId],
        )
      ).map(({ external_id, tags }) =>
        [nameOf(external_id), ...tags].join(" "),
      ),
  };
}

/**
 * The X sync Logic of a new reader on the real Storage, choice of the X keys,
 * balance and save of content. Doubles stand in for the X API, the log and the
 * enrichment job that follows a save. `answers` replaces single answers
 * by path, also after the start.
 */
export async function createXSyncWorld({
  answers: givenAnswers = {},
  crashBeforeRequest,
  isSelfHosted = false,
  balanceMicros,
  saveBatch,
  xUserId,
  ...readerOptions
}: Parameters<typeof createXSyncReader>[0] & {
  answers?: Record<string, unknown>;
  crashBeforeRequest?: string;
  isSelfHosted?: boolean;
  balanceMicros?: number;
  saveBatch?: SaveXSyncBatch;
  /** The X account that X reports; the one of the reader by default. */
  xUserId?: string;
} = {}) {
  const reader = await createXSyncReader(readerOptions);
  if (balanceMicros != null) {
    await query(
      `update public.user_profiles
          set entitlements = entitlements || jsonb_build_object(
            'usageBalancePaygMicros', $2::bigint)
        where id = $1`,
      [reader.userId, balanceMicros],
    );
  }
  const stopPoint = createStopPoint();
  let crashed = false;
  const context = createContext({
    fetch: async (input, init) => {
      const request = describeRequest(input, init);
      if (crashBeforeRequest && request.includes(crashBeforeRequest)) {
        crashed = true;
      }
      if (crashed) throw new TypeError("The X sync process has ended");
      await stopPoint.reach(request);
      return fetch(input, init);
    },
  });
  const events: RecordedCall[] = [];
  const answers: Record<string, unknown> = {
    "services.logger.warn": undefined,
    "services.xHistoryImportRunner.trigger": () => Effect.void,
    "services.xOwnKeys.requestAppBearerToken": () =>
      Promise.resolve(OWN_BEARER_TOKEN),
    "services.xSync.getAccount": {
      id: xUserId ?? reader.xUserId,
      username: "reader_x",
      followersCount: 4,
      followingCount: 3,
      likeCount: 2,
      postCount: 1,
    },
    "services.xSync.refreshAccessToken": {
      accessToken: "access-2",
      refreshToken: "refresh-2",
    },
    "services.xSync.listBookmarks": postPage(),
    "services.xSync.listLikedPosts": postPage(),
    "services.xSync.listOwnPosts": postPage(),
    "services.xSync.listFollowing": { profiles: [] },
    "services.xSync.listFollowers": { profiles: [] },
    "services.xSync.listBookmarkFolders": [],
    "services.xSync.createLikeSubscription": "subscription-1",
    "services.xSync.deleteSubscription": undefined,
    "services.xSync.listWebhooks": [],
    "services.xSync.createWebhook": "webhook-1",
    "services.xSync.deleteWebhook": undefined,
    ...givenAnswers,
  };
  const recorded = createRecordedDeps({
    events,
    answers: new Proxy(answers, {
      // The X service always answers with an Effect.
      get: (_target, path: string) =>
        path.startsWith("services.xSync.")
          ? (...args: unknown[]) =>
              attempt(async () => {
                await stopPoint.reach(path);
                const answer = answers[path];
                const result = await (typeof answer === "function"
                  ? answer(...args)
                  : answer);
                await stopPoint.reach(`answer to ${path}`);
                return result;
              })
          : answers[path],
    }),
  });
  const { services } = recorded.deps as Pick<FunctionHandlerDeps, "services"> &
    XSyncLogicDeps;
  const logic = new XSyncLogic({
    services,
    storage: context.storage,
    webhookId: "memex-webhook",
    webhookBaseUrl: "https://memex.example/x-sync-webhook",
    isSelfHosted,
    resolveXApiAccess: (userId) =>
      context.twitterWorkflow.resolveUserXApiAccess({
        twitterCredentials: context.storage.twitterCredentials,
        xOwnKeys: services.xOwnKeys,
        userId,
      }),
    getUsageBalanceMicros: (userId) =>
      context.contentBillingWorkflow.getTotalRemainingUsageBalanceMicros(
        userId,
      ),
  });

  const saveContent: SaveXSyncBatch = ({ userId, items }) => {
    const deps: FunctionHandlerDeps = {
      ...context,
      request: new Request(backend.stack.apiUrl),
      userId,
      isServiceRequest: true,
      getApiUrl: () => backend.stack.apiUrl,
      invokeRegisteredFunction: () => Promise.resolve({}),
      // The enrichment after a save ends with the process of the test.
      backgroundTaskTracker: {
        track: ({ promise }) => void promise.catch(() => {}),
      },
    };
    return context.pageInteractionsRuntimeWorkflow.saveContentEntityFunction(
      { items },
      deps,
    );
  };
  const batches: Parameters<SaveXSyncBatch>[0]["items"][] = [];
  const save: SaveXSyncBatch = async (params) => {
    await stopPoint.reach("save");
    batches.push(params.items);
    return (saveBatch ?? saveContent)(params);
  };

  return {
    ...recorded,
    ...reader,
    answers,
    logic: {
      sweep: (...args: Parameters<XSyncLogic["sweep"]>) =>
        runBoundaryEffect(logic.sweep(...args)),
      beforeOwnKeysChange: (userId: string) =>
        runBoundaryEffect(logic.beforeOwnKeysChange(userId)),
      afterOwnKeysChange: (userId: string) =>
        runBoundaryEffect(logic.afterOwnKeysChange(userId)),
      listUnfinishedImportUserIds: () =>
        runBoundaryEffect(logic.listUnfinishedImportUserIds()),
      runImport: (resumed = false) =>
        runBoundaryEffect(
          logic.runImport({ userId: reader.userId, resumed }, save),
        ),
      handleWebhookEvent: (
        ...args: Parameters<XSyncLogic["handleWebhookEvent"]>
      ) => runBoundaryEffect(logic.handleWebhookEvent(...args)),
    },
    /** The same work as in `logic`, for a test that stops it. */
    work: {
      sweep: () => logic.sweep({}, save),
      runImport: (resumed = false) =>
        logic.runImport({ userId: reader.userId, resumed }, save),
    },
    /** Stops the worker at the first call or request that contains `text`. */
    runUntil: (work: Effect.Effect<unknown, unknown>, text: string) =>
      stopPoint.runUntil(work, (point) => point.includes(text)),
    /** The Logic itself, for a caller that runs its Effects. */
    syncLogic: logic,
    databaseUrl: backend.stack.databaseUrl,
    save,
    batches,
    /** The X IDs of each saved batch, in the order of the save. */
    batchIds: () =>
      batches.map((items) =>
        items.map((item) =>
          nameOf((item.data as { external_id: string }).external_id),
        ),
      ),
    manage: (input: Parameters<XSyncLogic["manage"]>[0]["input"]) =>
      runBoundaryEffect(
        logic.manage({ input, userId: reader.userId, saveBatch: save }),
      ),
    manageSignedOut: (input: Parameters<XSyncLogic["manage"]>[0]["input"]) =>
      runBoundaryEffect(logic.manage({ input, userId: null, saveBatch: save })),
    /** The calls that change something at X, in order. */
    xWrites: () =>
      events
        .filter(({ path }) => /xSync\.(create|delete|refresh)/.test(path))
        .map(({ path, args }) => [path.split(".").at(-1), ...args]),
  };
}
