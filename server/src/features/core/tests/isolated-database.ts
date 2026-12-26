import { randomUUID } from "node:crypto";
import { App, setExperimental } from "@supabase/lite";
import { createClient } from "@supabase/supabase-js";
import { CONTENT_BODIES_STORAGE_BUCKET } from "@app/common/features/content-bodies/types";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { onTestFinished } from "vitest";
import {
  createDatabaseTemplate,
  openTestDatabase,
} from "../../../../../testing/e2e/pglite/database";
import { createTestObjectStorage } from "../../../../../testing/e2e/pglite/object-storage";
import type { BackendDatabase } from "../database/database";
import { openObjectStorage } from "../live/object-storage";

const ORIGIN = "http://127.0.0.1:54321";

/**
 * An in-process database with every migration, and its object store. `db` and
 * `objects` are clients for real Storage. `query` reads rows without the
 * Storage code that wrote them.
 */
export async function openIsolatedDatabase() {
  setExperimental("storage", true);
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
    storage: { enabled: true },
    options: { server: { disableFallback: true } },
  });
  app._storageAdapter = createTestObjectStorage();
  await app.init();
  // The storage gateway makes this bucket at its start.
  await connection.driver.query(
    "insert into storage.buckets (id, name, public) values ($1, $1, false)",
    [CONTENT_BODIES_STORAGE_BUCKET],
  );

  // The database has one connection, so two requests must not run at one time.
  let last: Promise<unknown> = Promise.resolve();
  const inOrder = <Result>(work: () => Promise<Result>): Promise<Result> => {
    const result = last.then(work);
    last = result.catch(() => undefined);
    return result;
  };

  const requests: string[] = [];
  const send: typeof fetch = (input, init) => {
    const request = new Request(input, init);
    requests.push(new URL(request.url).pathname);
    return inOrder(async () => app.fetch(request));
  };
  const db = createClient<BackendDatabase>(ORIGIN, secretKey, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: send },
  });
  const objects = openObjectStorage({
    publicOrigin: ORIGIN,
    serviceKey: secretKey,
    // The gateway gives a storage request the path and the key header that the
    // object store reads.
    fetch: (input, init) => {
      const request = new Request(input, init);
      const url = request.url.replace(
        MEMEX_PUBLIC_ENDPOINT_PATHS.storage,
        "/storage/v1",
      );
      const forwarded = new Request(url, request);
      forwarded.headers.set("apikey", secretKey);
      return send(forwarded);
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
    objects,
    /** The paths of the requests that arrived, also of those that wait. */
    requests,
    query,
    hold,
    createUser,
    close: () => connection.close(),
  };
}
