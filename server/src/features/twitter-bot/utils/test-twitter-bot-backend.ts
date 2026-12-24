import { createClient } from "@supabase/supabase-js";
import { withMemexApiRequests } from "@app/common/features/core/utils/instance/api-client-fetch";
import type { BackendDatabase } from "../../core/database/database";
import { createBackendStorage } from "../../core/live/backend-storage";
import { openObjectStorage } from "../../core/live/object-storage";
import type { TestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { createTestBackendWorkflows } from "../../core/tests/test-workflows";
import { TestBackendSentryService } from "../../error-handling/services/test-backend-sentry-service";
import { QdrantSearchStorage } from "../../search/storage/qdrant-search-storage";
import { XSyncStorage } from "../../x-sync/storage/x-sync-storage";
import { TestXSignInAuthService } from "../services/test-x-sign-in-auth-service";

type XAccount = { id: string; handle: string };

export function createXAccount(): XAccount {
  return {
    id: String(
      BigInt(`0x${crypto.randomUUID().slice(0, 13).replace("-", "")}`),
    ),
    handle: `x${crypto.randomUUID().slice(0, 8)}`,
  };
}

/**
 * The real workflows and Storage on the isolated backend. `fetch` sees each
 * request to it, so a test can fail one. Error reports and the Auth client are
 * test doubles. The client adds the X identity of the sign-in and calls the
 * real Memex Auth.
 */
export function createTestTwitterBot({
  stack,
  xAccount = createXAccount(),
  fetch: send = fetch,
  withoutSearch,
}: {
  stack: TestBackend["stack"];
  xAccount?: XAccount;
  fetch?: typeof fetch;
  withoutSearch?: boolean;
}) {
  const db = createClient<BackendDatabase>(
    stack.baseUrl,
    stack.serviceRoleKey,
    {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: withMemexApiRequests(send, [stack.baseUrl]) },
    },
  );
  const storage = createBackendStorage({
    db,
    initDb: () => undefined,
    getServerTimestamp: Date.now,
    ...openObjectStorage({
      publicOrigin: stack.baseUrl,
      serviceKey: stack.serviceRoleKey,
      fetch: send,
    }),
    xSync: new XSyncStorage({ db, encryptionKey: "" }),
    searchQdrant: withoutSearch
      ? undefined
      : new QdrantSearchStorage({
          endpoint: stack.qdrantUrl,
          apiKey: stack.qdrantApiKey,
          collection: stack.qdrantCollection,
          fetch: send,
        }),
  });
  const backendSentry = new TestBackendSentryService();
  const services = {
    ...createTestBackendServices({ db }),
    authAdmin: new TestXSignInAuthService({ stack, xAccount, fetch: send }),
    backendSentry,
  };
  const workflows = createTestBackendWorkflows({
    db,
    storage,
    services,
    getServerTimestamp: Date.now,
  });
  return { storage, services, workflows, reports: backendSentry.reports };
}

export async function readXBotAccounts(backend: TestBackend, xUserId: string) {
  const { rows } = await backend.db.query<{
    id: string;
    handle: string | null;
    placeholder: boolean;
  }>(
    `select account.id, account.is_twitter_bot_placeholder as placeholder,
            profile.metadata->'x_com'->>'handle' as handle
       from public.user_profiles account
       left join public.user_public_profiles profile
         on profile.user_id = account.id
      where account.twitter_user_id = $1`,
    [xUserId],
  );
  return rows;
}

export async function deleteXBotAccounts(
  backend: TestBackend,
  xUserIds: string[],
) {
  await backend.db.query(
    `delete from memex_auth."user" where id in (
       select id from public.user_profiles where twitter_user_id = any($1))`,
    [xUserIds],
  );
}
