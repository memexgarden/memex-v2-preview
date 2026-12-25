import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, type AddressInfo } from "node:net";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";

// In a jsdom test, Vite replaces a `new URL` with `import.meta.url`.
const REPO_ROOT = `${resolve(import.meta.dirname, "../../..")}/`;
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
    fetch: sendToServer,
    /** Reads and writes the database of the server without Storage code. */
    sql: {
      query: (sql: string, params: unknown[] = []) => runSql(sql, params),
      exec: (sql: string) => runSql(sql),
    } as Pick<PGlite, "query" | "exec">,
    stop,
  };
}

export type TestServer = Awaited<ReturnType<typeof startTestServer>>;
