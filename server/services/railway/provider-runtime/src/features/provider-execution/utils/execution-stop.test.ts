import { randomUUID } from "node:crypto";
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
import { Exit, Scope } from "effect";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import {
  chatCapture,
  setupCoordinator,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";
import { createStoredRequest } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const { request: captured, validAnswer } = chatCapture;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

type Options = Omit<
  NonNullable<Parameters<typeof setupCoordinator>[0]>,
  "request"
> &
  Parameters<typeof createStoredRequest>[1];

/** The coordinator of a request whose account is in the database. */
async function setup({ request, send, ...options }: Options = {}) {
  const stored = await createStoredRequest(database, { request, send });
  const scenario = setupCoordinator({
    ...options,
    request: stored.request,
    realStorage: stored.storage,
  });
  return { ...stored, ...scenario };
}

const rateLimited = (process: ScriptedProcess) => {
  process.line("stderr", "rate limit exceeded");
  process.end(1);
};

/** A run that waits for the delay after a rate limit. */
async function waitForRetry(turns: ((process: ScriptedProcess) => void)[]) {
  const scenario = await setup({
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
  it("ends a run that waits for its provider while the database cannot be read", async () => {
    const processStart = Promise.withResolvers<void>();
    let isReadable = true;
    const scenario = await setup({
      onProcessStart: () => processStart.promise,
      send: async (request) => {
        if (request.method === "GET" && !isReadable)
          throw new TypeError("fetch failed");
        return database.answer(request);
      },
    });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await expect.poll(() => scenario.log).toContain("process.start");

    isReadable = false;
    await runRuntimeEffect(scenario.coordinator.cancel(userId, executionId));
    isReadable = true;
    processStart.resolve();
    await scenario.settle();
    expect(scenario.live.map(({ type }) => type)).not.toContain(
      "message_delta",
    );
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    await expect(
      runRuntimeEffect(scenario.coordinator.cancel(userId, executionId)),
    ).rejects.toThrow("Execution is already terminal");
  });

  it("ends a run that reads the earlier messages, and frees the chat", async () => {
    const reading = Promise.withResolvers<void>();
    let isHeld = true;
    const scenario = await setup({
      send: async (request) => {
        if (
          isHeld &&
          request.method === "GET" &&
          request.url.includes("/chat_thread_messages")
        ) {
          isHeld = false;
          reading.resolve();
          await new Promise(() => undefined);
        }
        return database.answer(request);
      },
    });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await reading.promise;

    await runRuntimeEffect(scenario.coordinator.cancel(userId, executionId));
    await scenario.settle();
    expect(scenario.processes).toEqual([]);
    expect((await scenario.storedExecution()).status).toBe("cancelled");

    const next = setupCoordinator({
      request: { ...scenario.request, executionId: randomUUID() },
      realStorage: scenario.storage,
      turns: [(process) => process.answer(validAnswer)],
    });
    await next.run();
    expect(
      (await scenario.storedExecution(next.request.executionId)).status,
    ).toBe("completed");
  });

  it("refuses a Stop that comes after the end, while the run cleans up", async () => {
    const cleanUp = Promise.withResolvers<void>();
    const scenario = await setup({
      turns: [(process) => process.answer(validAnswer)],
      send: async (request) => {
        if (request.method === "PATCH" && request.url.includes("mcp_tokens"))
          await cleanUp.promise;
        return database.answer(request);
      },
    });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await expect
      .poll(async () => (await scenario.storedExecution()).status)
      .toBe("completed");
    await expect.poll(() => scenario.log).toContain("workspace.dispose");
    await expect(
      runRuntimeEffect(scenario.coordinator.cancel(userId, executionId)),
    ).rejects.toThrow("Execution is already terminal");
    cleanUp.resolve();
    await scenario.settle();
  });

  it("ends the wait after a rate limit without another provider start", async () => {
    const scenario = await waitForRetry([rateLimited]);
    await runRuntimeEffect(
      scenario.coordinator.cancel(
        scenario.request.userId,
        scenario.request.executionId,
      ),
    );
    await scenario.settle();
    scenario.expectNoDelay();
    expect(scenario.processes).toHaveLength(1);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect(
      scenario.live.filter((event) => event.type === "error"),
    ).toHaveLength(1);
  });

  it("does not start a citation repair after the answer", async () => {
    const prepareFollowUpTurn = vi.fn((text: string) => ({ repair: text }));
    const rejected = `Wrong.{{content:${captured.sourcePackets[0].id}}}`;
    const scenario = await setup({ protocol: { prepareFollowUpTurn } });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;
    await runRuntimeEffect(scenario.coordinator.cancel(userId, executionId));
    process.answer(rejected);
    await scenario.settle();
    expect(prepareFollowUpTurn).not.toHaveBeenCalled();
    expect(process.written).toEqual([{ cancel: true }]);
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
    expect(scenario.processes).toHaveLength(1);
    expect(
      scenario.log.filter((entry) => entry === "home.acquire"),
    ).toHaveLength(1);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: { message: "Provider runtime is shutting down", retryable: true },
    });
    const events = await scenario.storedEvents();
    expect(events.filter(({ type }) => type === "error")).toHaveLength(1);
  });

  it("stops the provider before it saves the chat of an interrupted run", async () => {
    const processScope = createRuntimeScope();
    const scenario = await setup({ processScope });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const before = scenario.log.length;
    await runRuntimeEffect(Scope.close(processScope, Exit.void));
    await scenario.settle();
    expect(scenario.log.slice(before)).toEqual([
      "process.cancel",
      "storage.persistChatExecution final",
      "chat.index",
      "storage.releaseSessionLease",
      "workspace.dispose",
      "home.dispose",
    ]);
    const [message] = await scenario.storedMessages();
    expect(message.role).toBe("user");
  });
});
