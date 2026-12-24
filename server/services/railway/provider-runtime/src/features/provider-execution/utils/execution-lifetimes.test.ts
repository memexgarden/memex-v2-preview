import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { Effect, Exit, Scope } from "effect";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { AiExecutionEvent } from "../../core/types";
import { answerWithActivity } from "../../core/utils/request-activity";
import { sendRequest } from "../../core/utils/request-test-helpers";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { handleExecutionRequest } from "../handlers/execution-routes";
import { ExecutionRequestLogic } from "../logic/execution-request-logic";
import { streamExecution } from "./stream-execution";
import {
  chatCapture,
  setupCoordinator,
} from "./test-execution-coordinator-scenario";
import { createStoredRequest } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000 });

const { validAnswer } = chatCapture;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

beforeAll(async () => {
  database = await openIsolatedDatabase();
}, 60_000);
afterAll(() => database?.close());

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function parseEvents(chunks: string[]): AiExecutionEvent[] {
  return chunks
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AiExecutionEvent);
}

/** A running execution in the database, with a server for its readers. */
async function createStreamHarness(send = database.answer) {
  const processScope = createRuntimeScope();
  const { storage, request, userId, storedEvents } = await createStoredRequest(
    database,
    { send },
  );
  const connection = await runRuntimeEffect(
    storage.getConnection(userId, request.connectionId),
  );
  const session = await runRuntimeEffect(
    storage.createSession({ userId, connection, request }),
  );
  const execution = await runRuntimeEffect(
    storage.createExecution({
      request,
      connection,
      session,
    }),
  );
  await runRuntimeEffect(
    storage.updateExecution({
      userId,
      executionId: execution.id,
      status: "running",
    }),
  );
  const eventPublisher = new DurableEventPublisher(storage);
  let activeSubscriptions = 0;
  const originalSubscribe = eventPublisher.subscribe.bind(eventPublisher);
  vi.spyOn(eventPublisher, "subscribe").mockImplementation(
    (executionId, listener) => {
      activeSubscriptions += 1;
      const unsubscribe = originalSubscribe(executionId, listener);
      let detached = false;
      return () => {
        if (detached) return;
        detached = true;
        activeSubscriptions -= 1;
        unsubscribe();
      };
    },
  );
  const executionRequests = new ExecutionRequestLogic({
    storage,
    createForTask: async () => {
      throw new Error("createForTask unused in stream harness");
    },
    resolveForExecution: async () => {
      throw new Error("resolveForExecution unused in stream harness");
    },
  });

  const activity = { active: 0 };
  const server: Server = createServer((request, response) => {
    void answerWithActivity({
      request,
      response,
      processScope,
      beginActive: () => {
        activity.active += 1;
        return () => {
          activity.active -= 1;
        };
      },
      handle: (req, res) =>
        handleExecutionRequest(
          {
            executionRequests,
            executionCoordinator: {
              approve: async () => undefined,
              cancel: () => Effect.void,
              steer: async () => undefined,
            },
            streamExecution: (streamParams) =>
              streamExecution({
                ...streamParams,
                executionRequests,
                eventPublisher,
                storage,
                processScope,
              }),
          },
          {
            request: req,
            response: res,
            url: new URL(req.url ?? "/", "http://runtime.test"),
            auth: { userId, isServiceAuthenticated: false },
          },
        ).pipe(
          Effect.asVoid,
          Effect.catch((error) =>
            Effect.sync(() => {
              const message =
                error instanceof Error ? error.message : String(error);
              res.writeHead(400, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: message }));
            }),
          ),
        ),
    });
  });

  const openStream = (after = 0) =>
    sendRequest(
      server,
      "GET",
      `/executions/${execution.id}/stream?after=${after}`,
    );

  return {
    processScope,
    eventPublisher,
    execution,
    storedEvents,
    activity,
    getActiveSubscriptions: () => activeSubscriptions,
    openStream,
  };
}

async function setupStoredCoordinator(
  options: Parameters<typeof setupCoordinator>[0] = {},
) {
  const stored = await createStoredRequest(database);
  const { request, storage: realStorage } = stored;
  return {
    ...stored,
    ...setupCoordinator({ ...options, request, realStorage }),
  };
}

describe("provider-runtime coordinator and attempt Effect scopes", () => {
  it("leaves an admitted execution running to completion after subscribers detach", async () => {
    const scenario = await setupStoredCoordinator();
    const execution = await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;

    const seen: AiExecutionEvent[] = [];
    const unsubscribe = scenario.events.subscribe(execution.id, (event) => {
      seen.push(event);
    });
    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "Part one. ",
    });
    await expect
      .poll(() => seen.some((event) => event.type === "message_delta"))
      .toBe(true);
    const countBeforeDetach = seen.length;

    unsubscribe();
    expect(scenario.coordinator.hasActiveExecutions()).toBe(true);
    expect(process.written).toEqual([]);

    process.answer(validAnswer);
    await scenario.settle();
    expect(seen).toHaveLength(countBeforeDetach);
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect((await scenario.storedEvents()).at(-1)?.type).toBe("completed");
    const messages = await scenario.storedMessages();
    expect(messages.map(({ role }) => role)).toEqual(["user", "assistant"]);
  });

  it("targets an active execution at most once on repeated authorized Stop and rejects unauthorized Stop", async () => {
    const scenario = await setupStoredCoordinator();
    const execution = await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;

    await expect(
      runRuntimeEffect(
        scenario.coordinator.cancel(await database.createUser(), execution.id),
      ),
    ).rejects.toThrow("Active execution not found");
    expect(process.written).toEqual([]);

    await Promise.all([
      runRuntimeEffect(
        scenario.coordinator.cancel(execution.userId, execution.id),
      ),
      runRuntimeEffect(
        scenario.coordinator.cancel(execution.userId, execution.id),
      ),
    ]);
    expect(process.written).toEqual([{ cancel: true }]);

    process.end(1);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");

    await expect(
      runRuntimeEffect(
        scenario.coordinator.cancel(execution.userId, execution.id),
      ),
    ).rejects.toThrow("Execution is already terminal");
  });

  it("cancels immediately when conversation restart overtakes a user Stop without duplicate cancel writes", async () => {
    const scenario = await setupStoredCoordinator({
      turns: [undefined!, (process) => process.answer(validAnswer)],
    });
    const first = await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [firstProcess] = scenario.processes;

    await runRuntimeEffect(scenario.coordinator.cancel(first.userId, first.id));
    expect(firstProcess.written).toEqual([{ cancel: true }]);
    expect(scenario.log).not.toContain("process.cancel");

    // The chat moves to another provider account.
    const next = {
      ...scenario.request,
      executionId: randomUUID(),
      connectionId: await scenario.connect(),
    };
    const before = scenario.log.length;
    await scenario.create(next);
    const restartLog = scenario.log.slice(before);
    expect(restartLog).toContain("process.cancel");
    expect(firstProcess.written).toEqual([{ cancel: true }]);
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("cancelled");
    expect((await scenario.storedExecution(next.executionId)).status).toBe(
      "completed",
    );
  });

  it("aborts an in-flight provider launch and disposes late-acquired resources when processScope closes", async () => {
    const processScope = createRuntimeScope();
    let workspaceStarted!: () => void;
    const workspaceEntered = new Promise<void>((resolve) => {
      workspaceStarted = resolve;
    });
    let releaseWorkspace!: () => void;
    const workspaceGate = new Promise<void>((resolve) => {
      releaseWorkspace = resolve;
    });

    const scenario = await setupStoredCoordinator({
      processScope,
      onWorkspaceAcquire: async () => {
        workspaceStarted();
        await workspaceGate;
      },
    });

    await scenario.create();
    await workspaceEntered;

    const closeDone = runRuntimeEffect(Scope.close(processScope, Exit.void));
    releaseWorkspace();
    await closeDone;
    await scenario.settle();

    expect(scenario.processes).toHaveLength(0);
    expect(scenario.log).toContain("workspace.acquire");
    expect(scenario.log).toContain("workspace.dispose");
    expect(scenario.log).toContain("home.dispose");
    expect(await scenario.storedLeases()).toEqual([{ lease: null }]);
  });
});

const isReplayRead = ({ method, url }: Request) =>
  method === "GET" && new URL(url).searchParams.has("sequence");

describe("provider-runtime stream subscriber Effect scopes", () => {
  it("detaches only a disconnecting subscriber and isolates other active readers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = await createStreamHarness();

    const first = harness.openStream();
    const second = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(2);

    harness.eventPublisher.appendLive({
      execution: harness.execution,
      payload: {
        type: "message_delta",
        messageId: "answer",
        text: "Shared prefix. ",
      },
    });
    await expect
      .poll(() =>
        parseEvents(first.chunks).some((e) => e.type === "message_delta"),
      )
      .toBe(true);
    await expect
      .poll(() =>
        parseEvents(second.chunks).some((e) => e.type === "message_delta"),
      )
      .toBe(true);
    const firstSnapshotCount = parseEvents(first.chunks).length;

    first.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);
    expect(first.response.listenerCount("close")).toBe(0);

    harness.eventPublisher.appendLive({
      execution: harness.execution,
      payload: { type: "completed", result: undefined as never },
    });
    await second.finished;

    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(parseEvents(first.chunks)).toHaveLength(firstSnapshotCount);
    const secondEvents = parseEvents(second.chunks);
    expect(secondEvents.map((e) => [e.sequence, e.type])).toEqual([
      [1, "message_delta"],
      [2, "completed"],
    ]);
  });

  it("releases a subscriber that disconnects while event replay is still loading", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const replay = Promise.withResolvers<void>();
    const harness = await createStreamHarness(async (request) => {
      if (isReplayRead(request)) await replay.promise;
      return database.answer(request);
    });

    const reader = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    reader.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
    replay.resolve();
    await expect.poll(() => harness.activity.active).toBe(0);
    expect(reader.chunks).toEqual([]);
  });

  it("deduplicates live events already covered by replay and closes immediately on a terminal cursor", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let onReplay: (() => Promise<void>) | undefined;
    const harness = await createStreamHarness(async (request) => {
      if (isReplayRead(request)) {
        const run = onReplay;
        onReplay = undefined;
        await run?.();
      }
      return database.answer(request);
    });

    // Advance publisher sequence to 2 before the reconnecting reader attaches.
    harness.eventPublisher.appendLive({
      execution: harness.execution,
      payload: { type: "status", status: "running" },
    });
    harness.eventPublisher.appendLive({
      execution: harness.execution,
      payload: {
        type: "message_delta",
        messageId: "answer",
        text: "Earlier. ",
      },
    });
    await harness.eventPublisher.flush(harness.execution.id);
    // The database has the live events before it answers the replay.
    onReplay = async () => {
      harness.eventPublisher.appendLive({
        execution: harness.execution,
        payload: {
          type: "message_delta",
          messageId: "answer",
          text: "Replayed. ",
        },
      });
      harness.eventPublisher.appendLive({
        execution: harness.execution,
        payload: { type: "completed", result: undefined as never },
      });
      await harness.eventPublisher.flush(harness.execution.id);
    };

    const resumed = harness.openStream(2);
    await resumed.finished;
    expect(
      parseEvents(resumed.chunks).map((event) => [event.sequence, event.type]),
    ).toEqual([
      [3, "message_delta"],
      [4, "completed"],
    ]);
    expect((await harness.storedEvents()).map(({ type }) => type)).toEqual([
      "status",
      "message_delta",
      "message_delta",
      "completed",
    ]);

    const caughtUp = harness.openStream(4);
    await caughtUp.finished;
    expect(parseEvents(caughtUp.chunks)).toEqual([]);
    expect(harness.getActiveSubscriptions()).toBe(0);
  });

  it("closes active subscriber streams cleanly when the process scope closes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = await createStreamHarness();

    const reader = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    await runRuntimeEffect(Scope.close(harness.processScope, Exit.void));
    await reader.finished;
    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
  });
});
