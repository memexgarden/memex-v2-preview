import { randomUUID } from "node:crypto";
import { App } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import { onTestFinished } from "vitest";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../testing/e2e/pglite/database";
import type { BackendDatabase } from "../database/database";

const ORIGIN = "http://127.0.0.1:54321";

/**
 * An in-process database with every migration. `db` is a client for real
 * Storage. `query` reads rows without the Storage code that wrote them.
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

  // The database has one connection, so two requests must not run at one time.
  let last: Promise<unknown> = Promise.resolve();
  const inOrder = <Result>(work: () => Promise<Result>): Promise<Result> => {
    const result = last.then(work);
    last = result.catch(() => undefined);
    return result;
  };

  const requests: string[] = [];
  const db = createClient<BackendDatabase>(ORIGIN, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input, init) => {
        const request = new Request(input, init);
        requests.push(new URL(request.url).pathname);
        return inOrder(async () => app.fetch(request));
      },
    },
  });

  const query = async <Row>(sql: string, values: unknown[]): Promise<Row[]> =>
    (await inOrder(() => connection.driver.query<Row>(sql, values))).rows;

  /** An open transaction holds each later statement until the release. */
  const hold = async () => {
    const held = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    onTestFinished(() => released.resolve());
    let transaction: Promise<void> = Promise.resolve();
    await inOrder(() => {
      transaction = connection.driver.transaction(async () => {
        held.resolve();
        await released.promise;
      });
      return Promise.race([held.promise, transaction]);
    });
    return () => {
      released.resolve();
      return transaction;
    };
  };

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

  return {
    db,
    /** The paths of the requests that arrived, also of those that wait. */
    requests,
    query,
    hold,
    createUser,
    close: () => connection.close(),
  };
}
