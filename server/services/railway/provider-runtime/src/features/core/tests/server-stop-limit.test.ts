import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import { createStoredRequest } from "../../provider-execution/utils/test-stored-execution";
import type { CreateConnectionParams } from "../../provider-state/types";
import { stopProviderRuntime } from "../live/stop-provider-runtime";
import { runRuntimeEffect } from "../utils/runtime-scope";
import { createHold, openTestRuntime } from "./test-shutdown-runtime";

const CAPTURE = fileURLToPath(
  new URL(
    "../../provider-execution/utils/__fixtures__/codex-commentary-web-search-capture.json",
    import.meta.url,
  ),
);

/** Repeats a recorded answer of Codex. A refresh waits for the file `renewed`. */
const CODEX = `
const { existsSync, readFileSync, writeFileSync } = require("node:fs");
const { createInterface } = require("node:readline");
const { frames } = JSON.parse(readFileSync(${JSON.stringify(CAPTURE)}, "utf8"));
const answers = ["initialize", "thread", "turn"];
const input = createInterface({ input: process.stdin });
input.on("close", () => process.exit(0));
input.on("line", (line) => {
  const { id } = JSON.parse(line);
  if (String(id).startsWith("refresh-")) {
    writeFileSync(__dirname + "/refreshing", "");
    setInterval(() => existsSync(__dirname + "/renewed") && process.exit(1), 50);
    return;
  }
  const start = frames.findIndex((frame) => frame.id && frame.id === id);
  if (start < 0) return;
  for (let index = start; index < frames.length; index += 1) {
    if (index > start && answers.includes(frames[index].id)) return;
    console.log(JSON.stringify(frames[index]));
  }
});
`;

type TestRuntime = Awaited<ReturnType<typeof openTestRuntime>>;
let opened: TestRuntime | undefined;

afterEach(async () => {
  vi.useRealTimers();
  await opened?.close();
  vi.restoreAllMocks();
});

/** Stops the runtime. The test moves the time of its limits. */
function stop(
  { runtime, processScope }: TestRuntime,
  pendingRequests = new Set<Promise<void>>(),
) {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout"],
    shouldAdvanceTime: true,
  });
  const stopped = vi.fn();
  void runRuntimeEffect(
    stopProviderRuntime({
      runtime,
      server: createServer(),
      pendingRequests,
      processScope,
    }),
  ).then(stopped);
  return stopped;
}

it("stores the answer when the saved state does not reach the storage", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const uploading = Promise.withResolvers<void>();
  opened = await openTestRuntime({
    codex: CODEX,
    onRequest: async ({ method, url }) => {
      if (method !== "POST" || !url.includes("/ai-runtime-state/")) return;
      uploading.resolve();
      await new Promise(() => undefined);
    },
  });
  const { userId, request, storedExecution, storedMessages } =
    await createStoredRequest(opened.database);
  const isAnswerStored = async () =>
    JSON.stringify(await storedMessages()).includes("RFC");
  await opened.runtime.executionCoordinator.create(userId, {
    ...request,
    input: { type: "text", text: "Which code means accepted?" },
  });
  await uploading.promise;

  const stopped = stop(opened);
  await vi.advanceTimersByTimeAsync(31_000);

  await expect.poll(isAnswerStored).toBe(true);
  await expect.poll(() => stopped.mock.calls.length).toBe(1);
  expect(await storedExecution()).toMatchObject({ status: "failed" });
}, 60_000);

it("ends before the platform kills the process", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const loginSave = createHold(
    ({ url, method }) =>
      method === "POST" &&
      new URL(url).pathname.endsWith("/ai_runtime_connections"),
  );
  opened = await openTestRuntime({
    codex: CODEX,
    onRequest: (request) => loginSave.pass(request),
  });
  const { runtime, directory, database } = opened;
  const codexLogin = {
    last_refresh: "2020-01-01T00:00:00Z",
    tokens: { access_token: "access", refresh_token: "used" },
  };
  const { userId } = await createStoredRequest(database, {
    connection: {
      authMode: "subscription",
      credential: JSON.stringify({
        version: 1,
        files: [
          {
            path: "auth.json",
            content: Buffer.from(JSON.stringify(codexLogin)).toString("base64"),
          },
        ],
      }),
      capabilities: {} as CreateConnectionParams["capabilities"],
    },
  });
  runtime.subscriptionKeepAlive.start();
  await runRuntimeEffect(
    runtime.subscriptionAuth.start({
      userId,
      provider: "claude",
      displayName: "Claude",
    }),
  );
  await loginSave.reached;
  await expect
    .poll(() => existsSync(join(directory, "refreshing")), { timeout: 10_000 })
    .toBe(true);

  const stopped = stop(opened);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(stopped).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(6_000);

  await expect.poll(() => stopped.mock.calls.length).toBe(1);
  expect(logged).toHaveBeenCalledWith("[provider-runtime] stop_unfinished", {
    processes: true,
    requests: false,
    modelDiscoveries: false,
    credentials: true,
    executions: false,
    autoTaggingRetry: false,
  });
  loginSave.release();
  await writeFile(join(directory, "renewed"), "");
  await expect.poll(() => runtime.processes.hasActiveProcesses()).toBe(false);
  await expect
    .poll(() => runtime.subscriptionAuth.hasActiveCeremonies())
    .toBe(false);
}, 60_000);

it("names a request as the only work that was not finished", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  opened = await openTestRuntime({ onRequest: async () => undefined });

  const stopped = stop(opened, new Set([new Promise<void>(() => undefined)]));
  await vi.advanceTimersByTimeAsync(56_000);

  await expect.poll(() => stopped.mock.calls.length).toBe(1);
  expect(logged).toHaveBeenCalledWith("[provider-runtime] stop_unfinished", {
    processes: false,
    requests: true,
    modelDiscoveries: false,
    credentials: false,
    executions: false,
    autoTaggingRetry: false,
  });
}, 60_000);
