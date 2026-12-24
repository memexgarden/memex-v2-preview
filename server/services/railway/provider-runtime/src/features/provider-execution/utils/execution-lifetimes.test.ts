import { createServer, type Server } from "node:http";
import { Effect, Exit, Scope } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiExecution, AiExecutionEvent } from "../../core/types";
import { answerWithActivity } from "../../core/utils/request-activity";
import { sendRequest } from "../../core/utils/request-test-helpers";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import { AiRuntimeStorage } from "../../provider-state/storage/ai-runtime-storage";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
import {
  createRecordedDatabase,
  eventRow,
  executionRow,
  testEncryption,
} from "../../provider-state/utils/test-recorded-database";
import { handleExecutionRequest } from "../handlers/execution-routes";
import { ExecutionRequestLogic } from "../logic/execution-request-logic";
import { streamExecution } from "./stream-execution";
import {
  chatCapture,
  setupCoordinator,
  toolFreeRequest,
} from "./test-execution-coordinator-scenario";

const { validAnswer } = chatCapture;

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

function createStreamHarness(
  answers: Parameters<typeof createRecordedDatabase>[0],
  options?: {
    onBeforeListEvents?: () => Promise<void>;
    onAfterListEvents?: () => void;
  },
) {
  const processScope = createRuntimeScope();
  const recorded = createRecordedDatabase(answers);
  const storage = new AiRuntimeStorage({
    db: recorded.db,
    encryption: testEncryption,
  });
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
  if (options?.onBeforeListEvents || options?.onAfterListEvents) {
    const originalListAfter = eventPublisher.listAfter.bind(eventPublisher);
    vi.spyOn(eventPublisher, "listAfter").mockImplementation(
      (userId, executionId, after) =>
        Effect.gen(function* () {
          yield* Effect.promise(async () => options.onBeforeListEvents?.());
          const result = yield* originalListAfter(userId, executionId, after);
          options.onAfterListEvents?.();
          return result;
        }),
    );
  }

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
            auth: { userId: "user-1", isServiceAuthenticated: false },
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

  const openStream = (executionId = "execution-1", after = 0) =>
    sendRequest(
      server,
      "GET",
      `/executions/${encodeURIComponent(executionId)}/stream?after=${after}`,
    );

  const execution = {
    id: "execution-1",
    userId: "user-1",
    connectionId: "connection-1",
    provider: "codex",
    taskKind: "chat",
    status: "running",
    request: toolFreeRequest({ executionId: "execution-1", userId: "user-1" }),
    capabilities: { provider: "codex" },
    lastEventSequence: 0,
    createdAt: "2026-12-08T09:00:00.000Z",
    updatedAt: "2026-12-08T09:00:00.000Z",
  } as AiExecution;

  return {
    processScope,
    requests: recorded.requests,
    eventPublisher,
    execution,
    activity,
    getActiveSubscriptions: () => activeSubscriptions,
    openStream,
  };
}

describe("provider-runtime coordinator and attempt Effect scopes", () => {
  it("leaves an admitted execution running to completion after subscribers detach", async () => {
    const scenario = setupCoordinator();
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
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "completed",
    });
    expect(scenario.live.at(-1)?.type).toBe("completed");
  });

  it("targets an active execution at most once on repeated authorized Stop and rejects unauthorized Stop", async () => {
    let status = "running";
    const scenario = setupCoordinator({
      storage: {
        getExecution: () => ({ status }),
      },
    });
    const execution = await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;

    await expect(
      runRuntimeEffect(scenario.coordinator.cancel("other-user", execution.id)),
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
    expect(scenario.lastCall("updateExecution")?.status).toBe("cancelled");

    status = "cancelled";
    await expect(
      runRuntimeEffect(
        scenario.coordinator.cancel(execution.userId, execution.id),
      ),
    ).rejects.toThrow("Execution is already terminal");
  });

  it("cancels immediately when conversation restart overtakes a user Stop without duplicate cancel writes", async () => {
    let threadConnection: string | undefined;
    const scenario = setupCoordinator({
      turns: [undefined!, (process) => process.answer(validAnswer)],
      storage: { getThreadSessionConnectionId: () => threadConnection },
    });
    const first = await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [firstProcess] = scenario.processes;

    await runRuntimeEffect(scenario.coordinator.cancel(first.userId, first.id));
    expect(firstProcess.written).toEqual([{ cancel: true }]);
    expect(scenario.log).not.toContain("process.cancel");

    threadConnection = "old-connection";
    const before = scenario.log.length;
    await scenario.create(toolFreeRequest({ executionId: "run-2" }));
    const restartLog = scenario.log.slice(before);
    expect(restartLog).toContain("process.cancel");
    expect(firstProcess.written).toEqual([{ cancel: true }]);
    await scenario.settle();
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

    const scenario = setupCoordinator({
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
    expect(scenario.log).toContain("storage.releaseSessionLease");
  });
});

describe("provider-runtime stream subscriber Effect scopes", () => {
  it("detaches only a disconnecting subscriber and isolates other active readers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createStreamHarness([
      { table: "ai_runtime_executions", data: executionRow() },
      { table: "ai_runtime_events", data: [] },
      { table: "ai_runtime_executions", data: executionRow() },
      { table: "ai_runtime_events", data: [] },
      {
        table: "rpc/append_ai_runtime_event",
        data: eventRow({
          sequence: 1,
          event_type: "message_delta",
          payload: { messageId: "answer", text: "Shared prefix. " },
        }),
      },
      {
        table: "rpc/append_ai_runtime_event",
        data: eventRow({
          sequence: 2,
          event_type: "completed",
          payload: {},
        }),
      },
    ]);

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
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });
    const harness = createStreamHarness(
      [
        { table: "ai_runtime_executions", data: executionRow() },
        { table: "ai_runtime_events", data: [] },
      ],
      { onBeforeListEvents: () => replayGate },
    );

    const reader = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    reader.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
    releaseReplay();
    await expect.poll(() => harness.activity.active).toBe(0);
    expect(reader.chunks).toEqual([]);
  });

  it("deduplicates live events already covered by replay and closes immediately on a terminal cursor", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let emitDuringReplay = true;

    const harness = createStreamHarness(
      [
        // Background persistence for initial appendLive calls (seq 1..2)
        {
          table: "rpc/append_ai_runtime_event",
          data: eventRow({ sequence: 1 }),
        },
        {
          table: "rpc/append_ai_runtime_event",
          data: eventRow({ sequence: 2 }),
        },
        // First stream (?after=2): replays sequence 3, then stops paging.
        { table: "ai_runtime_executions", data: executionRow() },
        {
          table: "ai_runtime_events",
          data: [
            eventRow({
              sequence: 3,
              event_type: "message_delta",
              payload: { messageId: "answer", text: "Replayed. " },
            }),
          ],
        },
        { table: "ai_runtime_events", data: [] },
        // hasTerminalEventThrough(sequence=2) -> false
        { table: "ai_runtime_events", data: [] },
        // Background persistence for live events emitted while replaying (seq 3..4)
        {
          table: "rpc/append_ai_runtime_event",
          data: eventRow({ sequence: 3 }),
        },
        {
          table: "rpc/append_ai_runtime_event",
          data: eventRow({
            sequence: 4,
            event_type: "completed",
            payload: {},
          }),
        },
        // Second stream (?after=4): no events after 4, terminal exists through 4.
        { table: "ai_runtime_executions", data: executionRow() },
        { table: "ai_runtime_events", data: [] },
        { table: "ai_runtime_events", data: [{ sequence: 4 }] },
      ],
      {
        onAfterListEvents: () => {
          if (!emitDuringReplay) return;
          emitDuringReplay = false;
          // Sequence 3 overlaps replay and sequence 4 completes while replaying is still true.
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
        },
      },
    );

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
    await harness.eventPublisher.flush("execution-1");

    const resumed = harness.openStream("execution-1", 2);
    await resumed.finished;
    expect(
      parseEvents(resumed.chunks).map((event) => [event.sequence, event.type]),
    ).toEqual([
      [3, "message_delta"],
      [4, "completed"],
    ]);
    expect(harness.requests).toContain(
      "GET ai_runtime_events?select=*&execution_id=eq.execution-1&user_id=eq.user-1&sequence=gt.2&order=sequence.asc&limit=500 (has signal)",
    );
    await harness.eventPublisher.flush("execution-1");

    const caughtUp = harness.openStream("execution-1", 4);
    await caughtUp.finished;
    expect(parseEvents(caughtUp.chunks)).toEqual([]);
    expect(harness.getActiveSubscriptions()).toBe(0);
  });

  it("closes active subscriber streams cleanly when the process scope closes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createStreamHarness([
      { table: "ai_runtime_executions", data: executionRow() },
      { table: "ai_runtime_events", data: [] },
    ]);

    const reader = harness.openStream();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    await runRuntimeEffect(Scope.close(harness.processScope, Exit.void));
    await reader.finished;
    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
  });
});
