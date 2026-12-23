import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AiExecution,
  AiExecutionEvent,
  AiExecutionEventPayload,
} from "../../core/types";
import { answerWithActivity } from "../../core/utils/request-activity";
import { sendRequest } from "../../core/utils/request-test-helpers";
import {
  closeRuntimeScope,
  createRuntimeScope,
} from "../../core/utils/runtime-scope";
import { DurableEventPublisher } from "../../provider-state/utils/append-only-event-publisher";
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
  vi.restoreAllMocks();
});

function parseEvents(chunks: string[]): AiExecutionEvent[] {
  return chunks
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as AiExecutionEvent);
}

function createLifetimeHarness(options?: {
  onListEvents?: (
    next: () => AiExecutionEvent[],
  ) => AiExecutionEvent[] | Promise<AiExecutionEvent[]>;
}) {
  const processScope = createRuntimeScope();
  const baseRequest = toolFreeRequest();
  const storedEvents: AiExecutionEvent[] = [];
  let storedExecution: AiExecution | undefined;
  let activeSubscriptions = 0;
  let listEventsFn: (
    userId: string,
    executionId: string,
    after: number,
  ) => Promise<AiExecutionEvent[]>;

  const scenario = setupCoordinator({
    request: baseRequest,
    storage: {
      createExecution: (params: { request: typeof baseRequest }) => {
        const now = "2026-12-08T09:00:00.000Z";
        storedExecution = {
          id: params.request.executionId,
          userId: params.request.userId,
          connectionId: params.request.connectionId,
          provider: "codex",
          taskKind: params.request.taskKind,
          status: "queued",
          request: params.request,
          capabilities: scenario.connection.capabilities,
          lastEventSequence: 0,
          createdAt: now,
          updatedAt: now,
        };
        return storedExecution;
      },
      getExecution: (
        userId: string,
        executionId: string,
        opts?: { includeLastEventSequence?: boolean },
      ) => {
        if (
          !storedExecution ||
          storedExecution.id !== executionId ||
          storedExecution.userId !== userId
        ) {
          throw new Error("Execution not found");
        }
        return {
          ...storedExecution,
          lastEventSequence:
            opts?.includeLastEventSequence === false
              ? storedExecution.lastEventSequence
              : (storedEvents.at(-1)?.sequence ?? 0),
        };
      },
      updateExecution: (params: {
        userId: string;
        executionId: string;
        status: AiExecution["status"];
        error?: AiExecution["error"];
        result?: AiExecution["result"];
      }) => {
        if (
          storedExecution &&
          storedExecution.id === params.executionId &&
          storedExecution.userId === params.userId
        ) {
          storedExecution = {
            ...storedExecution,
            status: params.status,
            error: params.error,
            result: params.result,
          };
        }
      },
      appendEvent: (params: {
        execution: AiExecution;
        payload: AiExecutionEventPayload;
      }) => {
        const sequence = storedEvents.length + 1;
        const event: AiExecutionEvent = {
          version: 1,
          id: `event-${sequence}`,
          executionId: params.execution.id,
          sequence,
          occurredAt: "2026-12-08T09:00:01.000Z",
          provider: params.execution.provider,
          ...params.payload,
        };
        storedEvents.push(event);
        return event;
      },
      listEvents: (userId: string, executionId: string, after: number) =>
        listEventsFn(userId, executionId, after),
      hasTerminalEventThrough: (params: {
        userId: string;
        executionId: string;
        sequence: number;
      }) =>
        storedEvents.some(
          (event) =>
            event.executionId === params.executionId &&
            event.sequence <= params.sequence &&
            (event.type === "completed" || event.type === "error"),
        ),
    },
  });

  listEventsFn = async (userId, executionId, after) => {
    if (
      !storedExecution ||
      storedExecution.id !== executionId ||
      storedExecution.userId !== userId
    ) {
      throw new Error("Execution not found");
    }
    const read = () =>
      storedEvents.filter(
        (event) => event.executionId === executionId && event.sequence > after,
      );
    return options?.onListEvents ? options.onListEvents(read) : read();
  };

  // Use the coordinator's real DurableEventPublisher and track active subscribers.
  const eventPublisher = scenario.coordinator[
    "events"
  ] as unknown as DurableEventPublisher;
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

  const storage = scenario.coordinator["storage"] as Parameters<
    typeof streamExecution
  >[0]["storage"] & {
    getExecution: (
      userId: string,
      executionId: string,
      opts?: { includeLastEventSequence?: boolean },
    ) => Promise<AiExecution>;
  };

  const executionRequests = new ExecutionRequestLogic({
    storage,
    createForTask: (userId, taskKind, prepareRequest) =>
      scenario.coordinator.createForTask(userId, taskKind, prepareRequest),
    resolveForExecution: async () => ({
      selection: {
        taskKind: baseRequest.taskKind,
        connection: scenario.connection,
        modelId: "codex::gpt",
        source: "explicit",
      },
      speed: "standard",
    }),
  });

  const activity = { active: 0 };
  const server: Server = createServer((request, response) => {
    const userId =
      typeof request.headers["x-test-user-id"] === "string"
        ? request.headers["x-test-user-id"]
        : baseRequest.userId;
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
      handle: async (req, res) => {
        try {
          await handleExecutionRequest(
            {
              executionRequests,
              executionCoordinator: scenario.coordinator,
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
          );
        } catch (error) {
          const message =
            error instanceof Error ? error.message : String(error);
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: message }));
        }
      },
    });
  });

  const callJson = async (
    method: string,
    path: string,
    opts?: { body?: unknown; userId?: string },
  ) => {
    const sent = sendRequest(server, method, path, {
      body: opts?.body,
      headers: opts?.userId ? { "x-test-user-id": opts.userId } : undefined,
    });
    await sent.finished;
    return {
      status: sent.response.statusCode,
      body: JSON.parse(sent.chunks.join("")),
    };
  };

  const openStream = (executionId: string, after = 0, userId?: string) =>
    sendRequest(
      server,
      "GET",
      `/executions/${encodeURIComponent(executionId)}/stream?after=${after}`,
      {
        headers: userId ? { "x-test-user-id": userId } : undefined,
      },
    );

  const startExecution = async () => {
    const accepted = await callJson("POST", "/executions", {
      body: {
        executionId: baseRequest.executionId,
        taskKind: baseRequest.taskKind,
        connectionId: baseRequest.connectionId,
        input: baseRequest.input,
        sourcePackets: baseRequest.sourcePackets,
        mcpPolicy: baseRequest.mcpPolicy,
        metadata: baseRequest.metadata,
        sourceEffectsProtocolVersion: baseRequest.sourceEffectsProtocolVersion,
      },
    });
    expect(accepted.status).toBe(202);
    await expect.poll(() => scenario.processes.length).toBe(1);
    return accepted.body.execution as AiExecution;
  };

  return {
    processScope,
    scenario,
    storedEvents,
    getStoredExecution: () => storedExecution,
    getActiveSubscriptions: () => activeSubscriptions,
    activity,
    callJson,
    openStream,
    startExecution,
  };
}

describe("provider-runtime Effect scopes", () => {
  it("detaches only a disconnecting subscriber and leaves the execution running", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createLifetimeHarness();
    const execution = await harness.startExecution();
    const [process] = harness.scenario.processes;

    const reader = harness.openStream(execution.id, 0);
    await expect
      .poll(() => parseEvents(reader.chunks).some((e) => e.type === "status"))
      .toBe(true);
    expect(harness.getActiveSubscriptions()).toBe(1);

    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "Part one. ",
    });
    await expect
      .poll(() =>
        parseEvents(reader.chunks).some((e) => e.type === "message_delta"),
      )
      .toBe(true);
    const countBeforeDisconnect = parseEvents(reader.chunks).length;

    // Client disconnects mid-stream.
    reader.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);
    expect(harness.scenario.coordinator.hasActiveExecutions()).toBe(true);
    expect(process.written).toEqual([]);

    // Execution continues producing output without writing to the dead reader.
    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "Part two.",
    });
    await expect
      .poll(() =>
        harness.storedEvents.some(
          (e) => e.type === "message_delta" && e.text === "Part two.",
        ),
      )
      .toBe(true);
    expect(parseEvents(reader.chunks)).toHaveLength(countBeforeDisconnect);

    process.answer(validAnswer);
    await harness.scenario.settle();
    expect(harness.getStoredExecution()?.status).toBe("completed");
  });

  it("releases a subscriber that disconnects while replay is still loading", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let releaseReplay!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });
    const harness = createLifetimeHarness({
      onListEvents: async (read) => {
        await replayGate;
        return read();
      },
    });
    const execution = await harness.startExecution();
    const [process] = harness.scenario.processes;

    const reader = harness.openStream(execution.id, 0);
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(1);

    reader.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);
    releaseReplay();

    process.answer(validAnswer);
    await harness.scenario.settle();
    expect(reader.chunks).toEqual([]);
    expect(harness.getStoredExecution()?.status).toBe("completed");
  });

  it("isolates multiple subscribers when one disconnects mid-execution", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createLifetimeHarness();
    const execution = await harness.startExecution();
    const [process] = harness.scenario.processes;

    const first = harness.openStream(execution.id, 0);
    const second = harness.openStream(execution.id, 0);
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(2);

    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "Shared prefix. ",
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
    expect(harness.scenario.coordinator.hasActiveExecutions()).toBe(true);

    process.answer(validAnswer);
    await second.finished;
    await harness.scenario.settle();

    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(parseEvents(first.chunks)).toHaveLength(firstSnapshotCount);
    const secondEvents = parseEvents(second.chunks);
    expect(secondEvents.at(-1)?.type).toBe("completed");
    expect(secondEvents.map((e) => e.sequence)).toEqual(
      secondEvents.map((e) => e.sequence).toSorted((a, b) => a - b),
    );
  });

  it("targets an accepted execution at most once on repeated authorized Stop and rejects unauthorized Stop", async () => {
    const harness = createLifetimeHarness();
    const execution = await harness.startExecution();
    const [process] = harness.scenario.processes;

    const unauthorized = await harness.callJson(
      "POST",
      `/executions/${execution.id}/cancel`,
      { userId: "other-user" },
    );
    expect(unauthorized).toEqual({
      status: 400,
      body: { error: "Active execution not found" },
    });
    expect(process.written).toEqual([]);

    const [firstStop, secondStop] = await Promise.all([
      harness.callJson("POST", `/executions/${execution.id}/cancel`),
      harness.callJson("POST", `/executions/${execution.id}/cancel`),
    ]);
    expect(firstStop).toEqual({ status: 202, body: { accepted: true } });
    expect(secondStop).toEqual({ status: 202, body: { accepted: true } });
    expect(process.written).toEqual([{ cancel: true }]);

    process.end(1);
    await harness.scenario.settle();
    expect(harness.getStoredExecution()?.status).toBe("cancelled");

    const afterTerminal = await harness.callJson(
      "POST",
      `/executions/${execution.id}/cancel`,
    );
    expect(afterTerminal).toEqual({
      status: 400,
      body: { error: "Execution is already terminal" },
    });
  });

  it("resumes observation on reconnection from replay cursor without resubmitting execution", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createLifetimeHarness();
    const execution = await harness.startExecution();
    const [process] = harness.scenario.processes;

    const initial = harness.openStream(execution.id, 0);
    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "First chunk. ",
    });
    await expect
      .poll(() =>
        parseEvents(initial.chunks).some((e) => e.type === "message_delta"),
      )
      .toBe(true);
    const seenBeforeDrop = parseEvents(initial.chunks);
    const cursor = seenBeforeDrop.at(-1)!.sequence;
    initial.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);

    // Emit another event while disconnected.
    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "Missed while offline. ",
    });
    await expect
      .poll(() => harness.storedEvents.some((e) => e.sequence > cursor))
      .toBe(true);

    // Reconnect from cursor while execution is still running.
    const resumed = harness.openStream(execution.id, cursor);
    await expect
      .poll(() =>
        parseEvents(resumed.chunks).some(
          (e) =>
            e.type === "message_delta" && e.text === "Missed while offline. ",
        ),
      )
      .toBe(true);

    process.answer(validAnswer);
    await resumed.finished;
    await harness.scenario.settle();

    // Still only one provider process and the same execution ID.
    expect(harness.scenario.processes).toHaveLength(1);
    const resumedEvents = parseEvents(resumed.chunks);
    expect(resumedEvents.every((e) => e.sequence > cursor)).toBe(true);
    expect(resumedEvents.at(-1)?.type).toBe("completed");
    const combinedSequences = [
      ...seenBeforeDrop.map((e) => e.sequence),
      ...resumedEvents.map((e) => e.sequence),
    ];
    expect(combinedSequences).toEqual(
      harness.storedEvents.map((e) => e.sequence),
    );

    // Reconnecting after the terminal sequence closes immediately with no duplicates.
    const finalSequence = resumedEvents.at(-1)!.sequence;
    const caughtUp = harness.openStream(execution.id, finalSequence);
    await caughtUp.finished;
    expect(parseEvents(caughtUp.chunks)).toEqual([]);
    expect(harness.getActiveSubscriptions()).toBe(0);
  });

  it("preserves final execution state and terminal events after all readers tear down", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createLifetimeHarness();
    const execution = await harness.startExecution();
    const [process] = harness.scenario.processes;

    const reader = harness.openStream(execution.id, 0);
    await expect
      .poll(() => parseEvents(reader.chunks).some((e) => e.type === "status"))
      .toBe(true);
    reader.response.destroy();
    await expect.poll(() => harness.getActiveSubscriptions()).toBe(0);

    // Finish the execution with zero subscribers attached.
    process.answer(validAnswer);
    await harness.scenario.settle();

    const fetched = await harness.callJson(
      "GET",
      `/executions/${execution.id}`,
    );
    expect(fetched.status).toBe(200);
    expect(fetched.body.execution).toMatchObject({
      id: execution.id,
      status: "completed",
      result: {
        executionId: execution.id,
        status: "completed",
        committedStateGeneration: 3,
      },
    });

    const replay = harness.openStream(execution.id, 0);
    await replay.finished;
    const replayedEvents = parseEvents(replay.chunks);
    expect(replayedEvents.map((e) => e.type)).toContain("message_completed");
    expect(replayedEvents.map((e) => e.type)).toContain("checkpoint_created");
    expect(replayedEvents.at(-1)?.type).toBe("completed");
    expect(harness.getActiveSubscriptions()).toBe(0);
  });

  it("closes active subscriber streams cleanly when the process scope closes", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const harness = createLifetimeHarness();
    const execution = await harness.startExecution();

    const reader = harness.openStream(execution.id, 0);
    await expect
      .poll(() => parseEvents(reader.chunks).some((e) => e.type === "status"))
      .toBe(true);
    expect(harness.getActiveSubscriptions()).toBe(1);

    await closeRuntimeScope(harness.processScope);
    await reader.finished;
    expect(harness.getActiveSubscriptions()).toBe(0);
    expect(reader.response.listenerCount("close")).toBe(0);

    await harness.scenario.coordinator.shutdown();
  });
});
