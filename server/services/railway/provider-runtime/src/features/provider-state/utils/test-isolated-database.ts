import { randomUUID } from "node:crypto";
import { App, setExperimental } from "@supabase/lite";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { openTestDatabase } from "../../../../../../../../testing/e2e/pglite/database";
import { createTestObjectStorage } from "../../../../../../../../testing/e2e/pglite/object-storage";
import { loadDatabaseTemplate } from "./test-database-template";

const ORIGIN = "http://127.0.0.1:54321";
type Send = (request: Request) => Promise<Response>;

/**
 * An in-process database with every migration, and its object storage. `db` is the client of the
 * runtime. `query` reads rows without the Storage code that wrote them.
 */
export async function openIsolatedDatabase() {
  setExperimental("storage", true);
  const connection = await openTestDatabase(await loadDatabaseTemplate());
  // This server ignores the condition of a unique index, so it would give one
  // account for each user. The same rule with the provider column avoids that.
  for (const statement of [
    "drop index public.ai_runtime_one_connected_openrouter_per_user",
    `create unique index ai_runtime_one_connected_openrouter_per_user
      on public.ai_runtime_connections (user_id, provider)
      where provider = 'openrouter' and status = 'connected'`,
  ])
    await connection.driver.query(statement, []);
  const secretKey = `sb_secret_${randomUUID().replaceAll("-", "")}`;
  const app = new App({
    connection,
    auth: {
      enabled: true,
      jwt_secret: randomUUID() + randomUUID(),
      publishable_key: "sb_publishable_memex_pglite",
      secret_key: secretKey,
      site_url: ORIGIN,
      email: { enable_confirmations: false },
    },
    storage: { enabled: true },
    options: { server: { disableFallback: true } },
  });
  app._storageAdapter = createTestObjectStorage();
  await app.init();
  // The storage gateway makes this bucket at its start.
  await connection.driver.query(
    "insert into storage.buckets (id, name, public) values ('ai-runtime-state', 'ai-runtime-state', false)",
    [],
  );
  // Two requests at one time would share a transaction and its role, because
  // the database has one connection.
  let last: Promise<unknown> = Promise.resolve();
  const inOrder = <Result>(work: () => Promise<Result>): Promise<Result> => {
    const result = last.then(work);
    last = result.catch(() => {});
    return result;
  };
  const answer: Send = async (request) => {
    const url = new URL(request.url);
    const select = url.searchParams.get("select");
    // PostgREST follows the only direct foreign key. This server also counts
    // join tables, so name the key for it.
    if (select)
      url.searchParams.set(
        "select",
        select.replace(
          "ai_runtime_connections(",
          "ai_runtime_connections!connection_id(",
        ),
      );
    return inOrder(async () => app.fetch(new Request(url, request)));
  };
  /** A client of the runtime. A test can hold a request in `send`. */
  const connect = (send: Send = answer): SupabaseClient =>
    createClient(ORIGIN, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: (input, init) => send(new Request(input, init)) },
    });
  const query = async <Row>(sql: string, values: unknown[]): Promise<Row[]> =>
    (await inOrder(() => connection.driver.query<Row>(sql, values))).rows;
  const createUser = async (): Promise<string> => {
    const userId = randomUUID();
    const email = `${userId}@example.com`;
    await query(
      'insert into memex_auth."user" (id, name, email, "emailVerified") values ($1, $2, $2, true)',
      [userId, email],
    );
    await query(
      "insert into public.user_profiles (id, email) values ($1, $2) on conflict (id) do nothing",
      [userId, email],
    );
    return userId;
  };
  const db = connect();
  // The first write and the first read take seconds on a slow machine. Here
  // they count toward the time limit of the setup, not of the first test.
  await createUser();
  const { error } = await db.from("ai_runtime_connections").select("id");
  if (error) throw new Error(error.message);
  return {
    db,
    origin: ORIGIN,
    secretKey,
    connect,
    answer,
    query,
    createUser,
    close: () => connection.close(),
  };
}
