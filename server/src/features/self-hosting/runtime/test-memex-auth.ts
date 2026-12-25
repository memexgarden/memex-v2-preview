import { randomBytes, createHash, generateKeyPairSync } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo, Server } from "node:net";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Pool } from "pg";
import { onTestFinished } from "vitest";

const SERVICE_FOLDER = path.resolve(
  __dirname,
  "../../../../services/railway/auth",
);
export const MEMEX_AUTH_ENTRY = path.join(SERVICE_FOLDER, "server.mjs");
export const MEMEX_AUTH_ORIGIN = "http://127.0.0.1:9999";

/** The settings of one Memex Auth that uses the database of the test stack. */
export function createMemexAuthEnv(databaseUrl: string) {
  const adminKey = randomBytes(32).toString("base64url");
  const signingKey = generateKeyPairSync("ec", {
    namedCurve: "P-256",
    privateKeyEncoding: { type: "pkcs8", format: "der" },
    publicKeyEncoding: { type: "spki", format: "der" },
  }).privateKey.toString("base64");
  const database = new URL(databaseUrl);
  database.searchParams.set(
    "options",
    "-c role=memex_auth_service -c search_path=memex_auth,pg_catalog",
  );
  return {
    adminKey,
    env: {
      MEMEX_DATABASE_URL: database.href,
      MEMEX_PUBLIC_ORIGIN: MEMEX_AUTH_ORIGIN,
      MEMEX_AUTH_SIGNING_KEY: signingKey,
      BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
      MEMEX_AUTH_ADMIN_HASHES: JSON.stringify([
        createHash("sha256").update(adminKey).digest("hex"),
      ]),
      MEMEX_AUTH_CALLER_HASHES: "{}",
      GOOGLE_CLIENT_ID: "test-client",
      GOOGLE_CLIENT_SECRET: "test-secret",
    },
  };
}

interface MemexAuthRuntime {
  pool: Pool;
  createHttpServer: () => Server;
  close: () => Promise<void>;
}

/** Runs the real service inside the test, on its own port. */
export async function startMemexAuth(databaseUrl: string) {
  const { adminKey, env } = createMemexAuthEnv(databaseUrl);
  const { createAuthRuntime } = (await import(
    /* @vite-ignore */ pathToFileURL(MEMEX_AUTH_ENTRY).href
  )) as { createAuthRuntime: (env: object) => Promise<MemexAuthRuntime> };
  const runtime = await createAuthRuntime(env);
  const server = runtime.createHttpServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(async () => {
    server.close();
    if (!runtime.pool.ending) await runtime.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    adminKey,
    runtime,
    url: `http://127.0.0.1:${port}/api/v1/auth`,
  };
}

export function jsonRequest(
  method: string,
  body: object,
  token?: string,
): RequestInit {
  return {
    method,
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  };
}

type QueryArguments = [text: unknown, values?: unknown, callback?: unknown];

/** The next statement for which `matches` is true fails, as on a lost connection. */
export function failNextStatement(
  pool: Pool,
  matches: (statement: string) => boolean,
) {
  let hasFailed = false;
  pool.on("acquire", (client) => {
    if (Object.hasOwn(client, "query")) return;
    const query = client.query.bind(client) as (
      ...input: QueryArguments
    ) => unknown;
    client.query = ((...input: QueryArguments) => {
      if (hasFailed || !matches(JSON.stringify(input))) return query(...input);
      hasFailed = true;
      const error = new Error("The test failed this statement");
      const callback = input.at(-1);
      if (typeof callback !== "function") return Promise.reject(error);
      callback(error);
      return undefined;
    }) as typeof client.query;
  });
  return { hasFailed: () => hasFailed };
}
