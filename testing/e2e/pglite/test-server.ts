import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import type { PGlite } from "@electric-sql/pglite";
import type {} from "vitest";

declare module "vitest" {
  interface ProvidedContext {
    /** The address where a test file takes a server and gives it back. */
    testServerPool: string;
  }
}

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const START_TIMEOUT_MS = 50_000;

async function findFreePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, "close");
  return port;
}

/** Sends a request of the data client to the path that the server has for it. */
async function sendToServer(input: RequestInfo | URL, init?: RequestInit) {
  const request = new Request(input, init);
  const url = new URL(request.url);
  url.pathname = url.pathname.replace(
    /^\/(auth|rest|storage|functions)\/v1(?=\/|$)/,
    "/api/v1/$1",
  );
  return fetch(url, {
    method: request.method,
    headers: request.headers,
    body: request.body ? await request.arrayBuffer() : undefined,
    signal: request.signal,
  });
}

/**
 * Starts the self-hosted server of the browser tests in its own process, with
 * an empty PGlite database. Its functions and its token check are the real
 * ones. Only the Services for other sites are doubles.
 */
export async function startTestServer() {
  const port = await findFreePort();
  const origin = `http://127.0.0.1:${port}`;
  const secretKey = `sb_secret_${randomUUID().replaceAll("-", "")}`;
  const output: string[] = [];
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
        QDRANT_URL: "http://qdrant.internal",
        QDRANT_API_KEY: "test",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk: Buffer) => output.push(chunk.toString()));
  const exited = once(child, "exit");
  const stop = async () => {
    child.kill("SIGTERM");
    await exited;
  };

  const deadline = Date.now() + START_TIMEOUT_MS;
  for (;;) {
    if (child.exitCode !== null || Date.now() > deadline) {
      if (child.exitCode === null) await stop();
      throw new Error(`The test server did not start.\n${output.join("")}`);
    }
    const isUp = await fetch(origin).then(
      () => true,
      () => false,
    );
    if (isUp) break;
    await new Promise((next) => setTimeout(next, 100));
  }

  return {
    ...connectTestServer({ origin, secretKey }),
    /** Gives the server an empty database and no outside answers. */
    reset: async () => {
      const response = await fetch(`${origin}/__e2e/reset`, { method: "POST" });
      if (!response.ok) throw new Error("The test server has no new database");
    },
    stop,
  };
}

/** The access of a test to a server that runs. */
export function connectTestServer({
  origin,
  secretKey,
}: {
  origin: string;
  secretKey: string;
}) {
  const runSql = async (sql: string, params?: unknown[]) => {
    const response = await fetch(`${origin}/__e2e/query`, {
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
    fetch: sendToServer,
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
    }: {
      address: string;
      body: string | Uint8Array;
      contentType?: string;
      status?: number;
    }) => {
      const response = await fetch(`${origin}/__e2e/outside`, {
        method: "POST",
        body: JSON.stringify({
          address,
          contentType,
          status,
          bodyBase64: Buffer.from(body).toString("base64"),
        }),
      });
      if (!response.ok) throw new Error(`No answer is set for ${address}`);
    },
  };
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;
export type TestServerAccess = ReturnType<typeof connectTestServer>;
