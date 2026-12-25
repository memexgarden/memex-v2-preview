import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { MEMEX_PUBLIC_ENDPOINT_PATHS } from "@app/common/features/core/utils/public-endpoints";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";

const SERVICE_ROOT = fileURLToPath(new URL("../../../..", import.meta.url));
const CAPTURE = fileURLToPath(
  new URL(
    "../../provider-execution/utils/__fixtures__/codex-commentary-web-search-capture.json",
    import.meta.url,
  ),
);
const SERVICE_TOKEN = "service-token";
/** The search index is no part of these tests. */
const CHAT_INDEXING_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.functions}/index-chat-thread`;
/** What the provider saves in its home for the next message. */
export const PROVIDER_STATE = "The state of the provider";

/** Repeats what Codex printed, and stops after `deltas` parts of the answer. */
const recordedCodex = (deltas: number) => `#!${process.execPath}
const { readFileSync, writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { frames } = JSON.parse(readFileSync(${JSON.stringify(CAPTURE)}, "utf8"));
const answers = ["initialize", "thread", "turn"];
const isFinal = frames.findLastIndex((frame) => frame.method === "item/started");
let deltas = 0;
writeFileSync(process.env.CODEX_HOME + "/state.txt", ${JSON.stringify(PROVIDER_STATE)});
const input = createInterface({ input: process.stdin });
input.on("close", () => process.exit(0));
input.on("line", (line) => {
  const start = frames.findIndex(({ id }) => id && id === JSON.parse(line).id);
  if (start < 0) return;
  for (let index = start; index < frames.length; index += 1) {
    if (index > start && answers.includes(frames[index].id)) return;
    if (index > isFinal && ++deltas > ${deltas}) return;
    console.log(JSON.stringify(frames[index]));
  }
});
`;

async function listen(server: ReturnType<typeof createServer>) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

/** A free port. The service cannot report a port that the system chose. */
async function findPort() {
  const server = createServer();
  const port = await listen(server);
  server.close();
  await once(server, "close");
  return port;
}

async function toRequest(message: IncomingMessage, url: URL) {
  const body = await buffer(message);
  return new Request(url, {
    method: message.method,
    headers: Object.entries(message.headers).flatMap(([name, value]) =>
      typeof value === "string" ? [[name, value] as [string, string]] : [],
    ),
    body: body.length ? body : undefined,
  });
}

/**
 * The real service, started as in production, with a database of its own
 * behind HTTP. Only the command of the provider is a recording.
 */
export async function openServerProcesses(encryptionKey: string) {
  const database = await openIsolatedDatabase();
  const directory = await mkdtemp(join(tmpdir(), "provider-runtime-process-"));
  const processes: ReturnType<typeof spawn>[] = [];

  const unknownRequests: string[] = [];

  // Stands in for the gateway in front of the database and the object storage.
  const gateway = createServer((message, response) => {
    void (async () => {
      const url = new URL(message.url ?? "/", database.origin);
      const { rest, storage } = MEMEX_PUBLIC_ENDPOINT_PATHS;
      const isRest = url.pathname.startsWith(`${rest}/`);
      if (!isRest && !url.pathname.startsWith(`${storage}/`)) {
        message.resume();
        if (url.pathname === CHAT_INDEXING_PATH) {
          response.end("{}");
          return;
        }
        unknownRequests.push(`${message.method} ${url.pathname}`);
        response.writeHead(501).end();
        return;
      }
      url.pathname = isRest
        ? url.pathname.replace(rest, "/rest/v1")
        : url.pathname.replace(storage, "/storage/v1");
      const request = await toRequest(message, url);
      request.headers.set("apikey", database.secretKey);
      request.headers.set("authorization", `Bearer ${database.secretKey}`);
      const answer = await database.answer(request);
      response.writeHead(answer.status, Object.fromEntries(answer.headers));
      response.end(Buffer.from(await answer.arrayBuffer()));
    })().catch((error) => response.writeHead(500).end(String(error)));
  });
  const apiUrl = `http://127.0.0.1:${await listen(gateway)}`;

  /** Starts the service, and gives its process and its HTTP interface. */
  async function start({ deltas = Infinity }: { deltas?: number } = {}) {
    const home = join(directory, String(processes.length));
    const codex = join(home, "codex.cjs");
    await mkdir(home);
    await writeFile(codex, recordedCodex(deltas), { mode: 0o755 });
    const port = await findPort();
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "src/server.ts"],
      {
        cwd: SERVICE_ROOT,
        env: {
          PATH: process.env.PATH,
          TMPDIR: home,
          PORT: String(port),
          MEMEX_API_URL: apiUrl,
          MEMEX_ANON_KEY: "anon",
          MEMEX_AUTH_KEY: "auth-key",
          MEMEX_SERVICE_ROLE_KEY: "service-role",
          MEMEX_STORAGE_KEY: "storage-key",
          PROVIDER_RUNTIME_AUTH_ROOT: join(home, "auth"),
          PROVIDER_RUNTIME_CODEX_COMMAND: codex,
          PROVIDER_RUNTIME_ENCRYPTION_KEY: encryptionKey,
          PROVIDER_RUNTIME_INTERNAL_TOKEN: SERVICE_TOKEN,
          PROVIDER_RUNTIME_STATE_ROOT: join(home, "state"),
          PROVIDER_RUNTIME_WORKSPACE_ROOT: join(home, "workspaces"),
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    processes.push(child);
    let log = "";
    child.stderr.on("data", (chunk) => (log += chunk));
    const call = (path: string, userId: string, body?: unknown) =>
      fetch(`http://127.0.0.1:${port}${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          "x-provider-runtime-token": SERVICE_TOKEN,
          "x-memex-user-id": userId,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    while (!(await call("/health", "").catch(() => undefined))?.ok) {
      if (child.exitCode !== null) throw new Error(`No service: ${log}`);
      await delay(50);
    }
    return { call, kill: () => stop(child) };
  }

  async function stop(child: ReturnType<typeof spawn>) {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill("SIGKILL");
    await once(child, "exit");
  }

  return {
    apiUrl,
    database,
    directory,
    unknownRequests,
    start,
    async close() {
      await Promise.all(processes.map(stop));
      gateway.close();
      await database.close();
      await rm(directory, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}
