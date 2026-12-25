import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { existsSync } from "node:fs";
import { Exit, Scope } from "effect";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import type { CodexProcess, CodexTurn } from "./test-codex-process";
import { setupCoordinator } from "./test-execution-coordinator-scenario";
import { chatCapture } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { request: captured, validAnswer } = chatCapture;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

const rateLimited = (process: CodexProcess) => {
  process.line("stderr", "rate limit exceeded");
  process.end(1);
};

/** A run that waits for the delay after a rate limit. */
async function waitForRetry(turns: CodexTurn[]) {
  const scenario = await setupCoordinator(database, {
    request: {
      taskKind: "auto_tagging",
      toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
    },
    turns,
  });
  await scenario.create();
  await expect
    .poll(() =>
      scenario.live.some(
        (event) => event.type === "status" && Boolean(event.message),
      ),
    )
    .toBe(true);
  const waitStart = performance.now();
  return {
    ...scenario,
    /** Every delay is longer than 5 seconds. */
    expectNoDelay: () =>
      expect(performance.now() - waitStart).toBeLessThan(5_000),
  };
}

beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("Stop of a provider run", () => {
  it("reaches a provider that starts while the Stop reads the execution", async () => {
    const processStart = Promise.withResolvers<void>();
    const statusRead = Promise.withResolvers<void>();
    const statusAnswer = Promise.withResolvers<void>();
    const scenario = await setupCoordinator(database, {
      onProcessStart: () => processStart.promise,
      send: async (request) => {
        const answer = await database.answer(request);
        const { pathname } = new URL(request.url);
        if (request.method === "GET" && pathname.endsWith("_executions")) {
          statusRead.resolve();
          await statusAnswer.promise;
        }
        return answer;
      },
    });
    await scenario.create();
    await expect.poll(() => scenario.launches.length).toBe(1);

    const stopped = scenario.stop();
    await statusRead.promise;
    processStart.resolve();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;
    process.delta("Started. ");
    await expect
      .poll(() => scenario.live.some((e) => e.type === "message_delta"))
      .toBe(true);
    expect(process.stops).toBe(0);

    statusAnswer.resolve();
    await stopped;
    expect(process.stops).toBe(1);
    process.end(1);
    await scenario.settle();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
  });

  it("ends a provider that does not follow the Stop", async () => {
    const scenario = await setupCoordinator(database);
    const process = await scenario.start();
    await scenario.stop();
    expect(process.stops).toBe(1);
    expect(scenario.log).not.toContain("process.cancel");
    await scenario.settle();
    expect(scenario.log).toContain("process.cancel");
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    expect(await scenario.openFiles()).toEqual([]);
  });

  it("ends the wait after a rate limit without another provider start", async () => {
    const scenario = await waitForRetry([rateLimited]);
    await scenario.stop();
    await scenario.settle();
    scenario.expectNoDelay();
    expect(scenario.launches).toHaveLength(1);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    const events = await scenario.storedEvents();
    expect(events.filter(({ type }) => type === "error")).toHaveLength(1);
  });

  it("does not start a citation repair after the answer", async () => {
    const scenario = await setupCoordinator(database);
    const process = await scenario.start();
    await scenario.stop();
    process.answer(`Wrong.{{content:${captured.sourcePackets[0].id}}}`);
    await scenario.settle();
    expect(process.turnInputs).toHaveLength(1);
    expect(process.stops).toBe(1);
    expect((await scenario.storedExecution()).status).toBe("cancelled");
  });
});

describe("Shutdown of a provider run", () => {
  it("ends the wait after a rate limit and reports the run once", async () => {
    const scenario = await waitForRetry([
      rateLimited,
      (process) => process.answer(validAnswer),
    ]);
    await runRuntimeEffect(scenario.coordinator.shutdown());
    scenario.expectNoDelay();
    expect(scenario.launches).toHaveLength(1);
    expect(await scenario.openFiles()).toEqual([]);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: { message: "Provider runtime is shutting down", retryable: true },
    });
    const events = await scenario.storedEvents();
    expect(events.filter(({ type }) => type === "error")).toHaveLength(1);
  });

  it("stops the provider before it saves the chat of an interrupted run", async () => {
    const processScope = createRuntimeScope();
    const scenario = await setupCoordinator(database, { processScope });
    const process = await scenario.start();
    const [{ cwd }] = scenario.launches;
    const workspaceAtEnd = process.wait().then(() => existsSync(cwd));
    const before = scenario.log.length;
    await runRuntimeEffect(Scope.close(processScope, Exit.void));
    await scenario.settle();
    expect(scenario.log.slice(before)).toEqual([
      "process.cancel",
      "process.end",
      "persist_ai_runtime_chat_messages",
      "chat final",
      "session released",
    ]);
    expect(await workspaceAtEnd).toBe(true);
    expect(await scenario.openFiles()).toEqual([]);
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
    const messages = await scenario.storedMessages();
    expect(messages.map(({ role }) => role)).toEqual(["user"]);
  });
});
