import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";
import { getFreePort } from "./free-port";
import { REPO_ROOT, type TestServerAccess } from "./test-server";
import { testPublishableKey } from "./project";
import { watchProcess } from "./watched-process";

const SERVICE_ROOT = `${REPO_ROOT}server/services/railway/provider-runtime/`;
const START_TIMEOUT_MS = 100_000;

type Frame = Record<string, unknown> & { id?: unknown; method?: string };
export type ProviderTurn = ReturnType<typeof createTurn>;

/**
 * Runs in the service before its own code. OpenAI accepts each key, OpenRouter
 * gives its recorded answers, and no other address outside this machine answers. The test database takes each table
 * with both keys as a join table, so the name of the key selects the right one.
 */
const OUTSIDE_WORLD = `
const send = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.hostname === "api.openai.com") return Response.json({ data: [] });
  if (url.hostname === "openrouter.ai") {
    const { answerOpenRouter } = await import(${JSON.stringify(
      pathToFileURL(`${REPO_ROOT}testing/e2e/fake-openrouter/answer.ts`),
    )});
    return answerOpenRouter(new Request(input, init));
  }
  if (url.hostname !== "127.0.0.1") throw new Error("Outside request: " + url.origin);
  const select = url.searchParams.get("select");
  if (select)
    url.searchParams.set(
      "select",
      select.replace("ai_runtime_connections(", "ai_runtime_connections!connection_id("),
    );
  return send(input instanceof Request ? new Request(url, input) : url, init);
};`;

/** The Codex command. The test process reads its input and writes its output. */
const codexCommand = (port: number) => `#!${process.execPath}
require("node:fs").writeFileSync(process.env.CODEX_HOME + "/state.txt", "state");
const test = require("node:net").connect(${port}, "127.0.0.1");
process.stdin.pipe(test).pipe(process.stdout);
`;

/** What Codex printed at the start of a recorded run. */
function readRecordedAnswers(): Frame[] {
  const { frames } = JSON.parse(
    readFileSync(
      `${SERVICE_ROOT}src/features/provider-execution/utils/__fixtures__/codex-commentary-web-search-capture.json`,
      "utf8",
    ),
  ) as { frames: Frame[] };
  return ["initialize", "thread", "turn"].map((id) =>
    frames.find((frame) => frame.id === id)!,
  );
}

/** One turn of Codex. The test writes its answer. */
function createTurn(socket: Socket) {
  const item = { id: "answer", type: "agentMessage", phase: "final_answer" };
  const send = (frame: Frame) =>
    void socket.write(JSON.stringify(frame) + "\n");
  let text = "";
  return {
    write: (part: string) => {
      if (!text) send({ method: "item/started", params: { item } });
      text += part;
      send({
        method: "item/agentMessage/delta",
        params: { itemId: item.id, delta: part },
      });
    },
    finish: () => {
      send({
        method: "item/completed",
        params: { item: { ...item, text } },
      });
      send({
        method: "turn/completed",
        params: { turn: { status: "completed" } },
      });
    },
    requestApproval: () =>
      send({
        id: 1,
        method: "item/mcpToolCall/requestApproval",
        params: { tool: "write" },
      }),
  };
}

/** Stands in for Codex, which is outside Memex. */
async function serveCodex() {
  const recorded = readRecordedAnswers();
  const turns: ProviderTurn[] = [];
  const started = new EventEmitter();
  const server = createServer((socket) => {
    // The service ends the command when the run ends.
    socket.on("error", () => undefined);
    createInterface({ input: socket }).on("line", (line) => {
      const { id, method } = JSON.parse(line) as Frame;
      if (id === undefined) return;
      const answer = recorded.find((frame) => frame.id === id) ?? {
        id,
        // No model of its own, for the list of models.
        result: { data: [] },
      };
      socket.write(JSON.stringify(answer) + "\n");
      if (method !== "turn/start") return;
      turns.push(createTurn(socket));
      started.emit("turn");
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    port: (server.address() as AddressInfo).port,
    nextTurn: async () => {
      if (turns.length === 0) await once(started, "turn");
      return turns.shift()!;
    },
    close: () => void server.close(),
  };
}

/**
 * Starts the provider runtime as in production, on the database of the test
 * server. The chat rows of a run are its own. Only Codex is a stand-in.
 */
export async function startProviderRuntime({
  origin: apiOrigin,
  secretKey,
  sql,
  useProviderRuntime,
}: Pick<
  TestServerAccess,
  "origin" | "secretKey" | "sql" | "useProviderRuntime"
>) {
  await sql.exec(
    `insert into storage.buckets (id, name, public)
     values ('ai-runtime-state', 'ai-runtime-state', false)
     on conflict do nothing`,
  );
  const directory = await mkdtemp(join(tmpdir(), "chat-provider-runtime-"));
  const codex = await serveCodex();
  const command = join(directory, "codex.cjs");
  await writeFile(command, codexCommand(codex.port), { mode: 0o755 });
  const port = await getFreePort();
  const internalToken = crypto.randomUUID();
  const child = spawn(
    process.execPath,
    [
      "--import",
      `data:text/javascript,${encodeURIComponent(OUTSIDE_WORLD)}`,
      "--import",
      "tsx",
      "src/server.ts",
    ],
    {
      cwd: SERVICE_ROOT,
      env: {
        PATH: process.env.PATH,
        TMPDIR: directory,
        PORT: String(port),
        MEMEX_API_URL: apiOrigin,
        MEMEX_ANON_KEY: testPublishableKey,
        MEMEX_AUTH_KEY: secretKey,
        MEMEX_SERVICE_ROLE_KEY: secretKey,
        MEMEX_STORAGE_KEY: secretKey,
        PROVIDER_RUNTIME_AUTH_ROOT: join(directory, "auth"),
        PROVIDER_RUNTIME_CODEX_COMMAND: command,
        PROVIDER_RUNTIME_ENCRYPTION_KEY: crypto.randomUUID(),
        PROVIDER_RUNTIME_INTERNAL_TOKEN: internalToken,
        PROVIDER_RUNTIME_MEMEX_MCP_URL: `${apiOrigin}/mcp-server`,
        PROVIDER_RUNTIME_STATE_ROOT: join(directory, "state"),
        PROVIDER_RUNTIME_WORKSPACE_ROOT: join(directory, "workspaces"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const service = watchProcess(child);
  const origin = `http://127.0.0.1:${port}`;
  const stop = async () => {
    await service.stop();
    codex.close();
    await rm(directory, { recursive: true, force: true, maxRetries: 5 });
  };
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!(await fetch(`${origin}/health`).catch(() => undefined))?.ok) {
    service.failOnEarlyEnd();
    if (Date.now() > deadline) {
      await stop();
      throw new Error(`No provider runtime.\n${service.readOutput()}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  await useProviderRuntime({ serviceUrl: origin, internalToken });
  return {
    origin,
    fetch: service.fetch,
    nextTurn: codex.nextTurn,
    readOutput: service.readOutput,
    stop,
  };
}
