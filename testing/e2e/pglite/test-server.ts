import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { getFreePort } from "./free-port";
import { fetchFromProcess, watchProcess } from "./watched-process";

declare module "vitest" {
  interface ProvidedContext {
    /** The address where a test file takes a server and gives it back. */
    testServerPool: string;
  }
}

// In a jsdom test, Vite replaces a `new URL` with `import.meta.url`.
export const REPO_ROOT = `${resolve(import.meta.dirname, "../../..")}/`;
const START_TIMEOUT_MS = 50_000;

/** Gives a request of the data client the path that the server has for it. */
async function toServerRequest(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(
    /^\/(auth|rest|storage|functions)\/v1(?=\/|$)/,
    "/api/v1/$1",
  );
  const body = request.body ? await request.arrayBuffer() : undefined;
  const { method, headers, signal } = request;
  return [url, { method, headers, body, signal }] as const;
}

/**
 * Starts the self-hosted server of the browser tests in its own process, with
 * an empty PGlite database from the template file. Its functions and its token
 * check are the real ones. Only the Services for other sites are doubles.
 */
export async function startTestServer(databaseTemplate: string) {
  const port = await getFreePort();
  const origin = `http://127.0.0.1:${port}`;
  const secretKey = `sb_secret_${randomUUID().replaceAll("-", "")}`;
  const child = spawn(
    `${REPO_ROOT}node_modules/.bin/tsx`,
    [
      "--tsconfig",
      "server/tsconfig.json",
      "testing/e2e/pglite/start-app.ts",
      String(port),
    ],
    {
      cwd: REPO_ROOT,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        // The types of the phone app require it.
        NODE_ENV: "development",
        MEMEX_E2E_SECRET_KEY: secretKey,
        MEMEX_E2E_DATABASE_TEMPLATE: databaseTemplate,
        QDRANT_URL: "http://qdrant.internal",
        QDRANT_API_KEY: "test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const { stop, readOutput, ...server } = watchProcess(child);

  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    server.failOnEarlyEnd();
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`The test server did not start.\n${readOutput()}`);
    }
    const isUp = await fetch(origin).then(
      () => true,
      () => false,
    );
    if (isUp) break;
    await new Promise((next) => setTimeout(next, 100));
  }

  return {
    origin,
    secretKey,
    waitForEarlyEnd: server.waitForEarlyEnd,
    /** Gives the server an empty database and no outside answers. */
    reset: async () => {
      const response = await server.fetch(`${origin}/__e2e/reset`, {
        method: "POST",
      });
      if (!response.ok) throw new Error("The test server has no new database");
    },
    stop,
  };
}

/**
 * Takes a server from the pool of the run. The pool started it, so the pool
 * knows why it ended.
 */
export async function takeTestServer(pool: string) {
  const ask = async (path: string) => {
    const response = await fetch(`${pool}${path}`);
    if (!response.ok) throw new Error(await response.text());
    return response.json();
  };
  const { origin, secretKey } = (await ask("/take")) as {
    origin: string;
    secretKey: string;
  };
  const query = `?origin=${encodeURIComponent(origin)}`;
  const fetchFromServer = fetchFromProcess(async () => {
    const reason: string | null = await ask(`/early-end${query}`);
    return reason === null ? undefined : new Error(reason);
  });
  const runSql = async (sql: string, params?: unknown[]) => {
    const response = await fetchFromServer(`${origin}/__e2e/query`, {
      method: "POST",
      body: JSON.stringify({ sql, params }),
    });
    if (!response.ok) throw new Error(`The test query failed: ${sql}`);
    return response.json();
  };
  return {
    origin,
    /** The key with all rights on the database, for the setup of a test. */
    secretKey,
    fetch: async (input: RequestInfo | URL, init?: RequestInit) =>
      fetchFromServer(...(await toServerRequest(input, init))),
    /** Reads and writes the database of the server without Storage code. */
    sql: {
      query: (sql: string, params: unknown[] = []) => runSql(sql, params),
      exec: (sql: string) => runSql(sql),
    } as Pick<PGlite, "query" | "exec">,
    /** Sets what the server gets from an address outside Memex. */
    answerOutside: async ({
      address,
      body,
      contentType = "text/html; charset=utf-8",
      status = 200,
      isHeld = false,
    }: {
      address: string;
      body: string | Uint8Array;
      contentType?: string;
      status?: number;
      /** Holds the answer until the test sets one without this option. */
      isHeld?: boolean;
    }) => {
      const response = await fetchFromServer(`${origin}/__e2e/outside`, {
        method: "POST",
        body: JSON.stringify({
          address,
          contentType,
          status,
          isHeld,
          bodyBase64: Buffer.from(body).toString("base64"),
        }),
      });
      if (!response.ok) throw new Error(`No answer is set for ${address}`);
    },
    /** Lets the server use this provider runtime until the file ends. */
    useProviderRuntime: async (runtime: {
      serviceUrl: string;
      internalToken: string;
    }) => {
      const response = await fetchFromServer(
        `${origin}/__e2e/provider-runtime`,
        { method: "POST", body: JSON.stringify(runtime) },
      );
      if (!response.ok) throw new Error("The provider runtime is not set");
    },
    giveBack: async () => void (await ask(`/give-back${query}`)),
  };
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;
export type TestServerAccess = Awaited<ReturnType<typeof takeTestServer>>;
