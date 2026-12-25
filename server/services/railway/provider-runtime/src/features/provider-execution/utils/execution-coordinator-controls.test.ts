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
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import {
  setupCoordinator,
  type CoordinatorOptions,
} from "./test-execution-coordinator-scenario";
import { chatCapture } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { validAnswer } = chatCapture;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

/** A run whose provider works. */
async function startRun(options?: CoordinatorOptions) {
  const scenario = await setupCoordinator(database, options);
  const process = await scenario.start();
  return {
    ...scenario,
    process,
    steer: (userId = scenario.userId) =>
      runRuntimeEffect(
        scenario.coordinator.steer(
          userId,
          scenario.request.executionId,
          "Shorter",
        ),
      ),
  };
}

describe("ExecutionCoordinator controls", () => {
  it("keeps the streamed text of a stopped run", async () => {
    const scenario = await startRun();
    scenario.process.delta("Started. ");
    await expect
      .poll(() => scenario.live.some((e) => e.type === "message_delta"))
      .toBe(true);
    await scenario.stop();
    expect(scenario.process.stops).toBe(1);
    scenario.process.end(1);
    await scenario.settle();
    expect(await scenario.storedExecution()).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled", message: "Execution cancelled" },
    });
    const messages = await scenario.storedMessages();
    const answer = messages.find(({ id }) => id.endsWith(":assistant"));
    expect(JSON.stringify(answer?.content)).toContain("Started.");
  });

  it("stops a run before its process starts, and refuses to stop it again", async () => {
    const scenario = await setupCoordinator(database);
    await scenario.create();
    await scenario.stop();
    await scenario.settle();
    expect(scenario.launches).toEqual([]);
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    await expect(scenario.stop()).rejects.toThrow(
      "Execution is already terminal",
    );
  });

  it("ends a steering request when the run ends without an answer to it", async () => {
    const { process, ...scenario } = await startRun();
    process.answersSteering = false;
    const failure = expect(scenario.steer()).rejects.toThrow(
      "The run ended before Codex took the steering message",
    );
    await expect.poll(() => process.steers).toEqual(["Shorter"]);
    process.answer(validAnswer);
    await failure;
    await scenario.settle();
    const events = await scenario.storedEvents();
    expect(events.map(({ type }) => type)).not.toContain("user_message");
  });

  it("steers the active run of its owner", async () => {
    const { process, ...scenario } = await startRun();
    await expect(scenario.steer(await database.createUser())).rejects.toThrow(
      "Active execution not found",
    );
    await scenario.steer();
    expect(process.steers).toEqual(["Shorter"]);
    expect(scenario.live.at(-1)).toMatchObject({
      type: "user_message",
      input: { type: "text", text: "Shorter" },
    });
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("user_message");
    process.answer(validAnswer);
    await scenario.settle();
  });

  it("interrupts a run whose connection another replica disconnected", async () => {
    const scenario = await startRun();
    await runRuntimeEffect(
      scenario.storage.revokeConnection(
        scenario.userId,
        scenario.request.connectionId,
      ),
    );
    await scenario.settle();
    expect(scenario.launches[0].signal?.aborted).toBe(true);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "interrupted",
      error: { code: "connection_revoked" },
    });
  });

  it("tolerates four failed connection checks and stops the run at the fifth", async () => {
    let isDown = false;
    const abortedAtCheck: (boolean | undefined)[] = [];
    const scenario = await startRun({
      send: async (request) => {
        const isCheck =
          request.method === "GET" &&
          new URL(request.url).pathname.endsWith("/ai_runtime_connections");
        if (!isDown || !isCheck) return database.answer(request);
        abortedAtCheck.push(scenario.launches[0].signal?.aborted);
        return Response.json({ message: "timeout" }, { status: 500 });
      },
    });
    isDown = true;
    await scenario.settle();
    expect(abortedAtCheck.filter((isAborted) => !isAborted)).toHaveLength(5);
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: { message: "Could not verify provider connection" },
    });
  });

  it("stops the active processes at shutdown and refuses new runs", async () => {
    const scenario = await startRun();
    const before = scenario.log.length;
    await runRuntimeEffect(scenario.coordinator.shutdown());
    expect(scenario.log.slice(before)).toEqual([
      "process.cancel",
      "process.end",
      "execution failed",
      "event error",
      "client error",
      "persist_ai_runtime_chat_messages",
      "chat final",
      "session released",
    ]);
    expect(await scenario.openFiles()).toEqual([]);
    const next = scenario.nextRequest();
    await expect(scenario.create(next)).rejects.toThrow(
      "Provider runtime is shutting down",
    );
    expect(await scenario.storedExecution(next.executionId)).toBeUndefined();
  });
});
