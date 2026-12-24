import { randomUUID } from "node:crypto";
import { App } from "@supabase/lite";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../../../../testing/e2e/pglite/database";

const ORIGIN = "http://127.0.0.1:54321";

/**
 * An in-process database with every migration. `db` is the client of the
 * runtime. `query` reads rows without the Storage code that wrote them.
 */
export async function openIsolatedDatabase() {
  const connection = await openTestDatabase(await createDatabaseTemplate());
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
    options: { server: { disableFallback: true } },
  });
  await app.init();
  const db: SupabaseClient = createClient(ORIGIN, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => app.fetch(new Request(input, init)),
    },
  });
  const query = async <Row>(sql: string, values: unknown[]): Promise<Row[]> =>
    (await connection.driver.query<Row>(sql, values)).rows;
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
  return { db, query, createUser, close: () => connection.close() };
}
