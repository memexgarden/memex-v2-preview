import { Effect } from "effect";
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
import type { AiExecutionRequest } from "../../core/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { openIsolatedDatabase } from "../../provider-state/utils/test-isolated-database";
import { ExecutionCapacity } from "./execution-capacity";
import type { CodexProcess } from "./test-codex-process";
import { setupCoordinator } from "./test-execution-coordinator-scenario";
import { chatCapture, refuseWrites } from "./test-stored-execution";

// Each test uses a real database, which is slow on a loaded machine.
vi.setConfig({ testTimeout: 20_000, expect: { poll: { timeout: 10_000 } } });

const { request: captured, validAnswer } = chatCapture;
const answer = (process: CodexProcess) => process.answer(validAnswer);
const messageOf = ({ executionId }: AiExecutionRequest) =>
  `${executionId}:user`;
let database: Awaited<ReturnType<typeof openIsolatedDatabase>>;

function limitedCapacity(maxConcurrentExecutions: number) {
  return new ExecutionCapacity({
    maxConcurrentExecutions,
    maxConcurrentExecutionsPerUser: maxConcurrentExecutions,
    maxConcurrentSummariesPerUser: maxConcurrentExecutions,
  });
}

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

describe("ExecutionCoordinator admission", () => {
  it("refuses requests that the connection or the caller does not allow", async () => {
    const scenario = await setupCoordinator(database);
    const other = await setupCoordinator(database);
    const { request, userId, coordinator } = scenario;

    await expect(
      scenario.create({ ...request, userId: other.userId }),
    ).rejects.toThrow("Execution user id or task kind mismatch");
    await expect(
      runRuntimeEffect(
        coordinator.createForTask(
          userId,
          request.taskKind,
          other.storage
            .getConnection(other.userId, other.request.connectionId)
            .pipe(Effect.map((connection) => ({ request, connection }))),
        ),
      ),
    ).rejects.toThrow("Execution credential account mismatch");
    await expect(
      scenario.create({
        ...request,
        conversationRestart: { messageId: "message-1" },
        sessionBindingId: "session-1",
      }),
    ).rejects.toThrow(
      "Conversation restart requires a chat thread and a message target",
    );
    await expect(
      scenario.create({
        ...request,
        metadata: { restartProviderSession: true },
      }),
    ).rejects.toThrow("Provider session restart requires a Memex thread ID");
    await database.query(
      "update public.ai_runtime_connections set status = 'reauthentication_required' where id = $1",
      [request.connectionId],
    );
    await expect(scenario.create()).rejects.toThrow(
      "Runtime connection requires authentication",
    );

    expect(coordinator.hasActiveExecutions()).toBe(false);
    expect(await scenario.storedExecution()).toBeUndefined();
    expect(scenario.launches).toEqual([]);
  });

  it("refuses a run above the capacity and frees the capacity after each run or failure", async () => {
    const capacity = limitedCapacity(1);
    const scenario = await setupCoordinator(database, { capacity });
    const process = await scenario.start();
    const tagging = scenario.nextRequest({
      metadata: {},
      taskKind: "auto_tagging",
    });
    await expect(scenario.create(tagging)).rejects.toThrow(
      "Execution capacity is full; retry admission later",
    );
    expect(await scenario.storedExecution(tagging.executionId)).toBeUndefined();
    answer(process);
    await scenario.settle();
    expect(capacity.snapshot().activeExecutions).toBe(0);

    const failing = await setupCoordinator(database, {
      capacity,
      send: refuseWrites(database, {
        target: "ai_runtime_executions",
        message: "insert failed",
      }),
    });
    await expect(failing.create()).rejects.toThrow("insert failed");
    expect(capacity.snapshot().activeExecutions).toBe(0);
  });

  it("fails the execution when its message cannot be saved", async () => {
    const scenario = await setupCoordinator(database, {
      send: refuseWrites(database, {
        target: "persist_ai_runtime_chat_messages",
        message: "message not saved",
      }),
    });
    await expect(scenario.create()).rejects.toThrow("message not saved");
    expect(await scenario.storedExecution()).toMatchObject({
      status: "failed",
      error: {
        code: "internal_error",
        message: "message not saved",
        retryable: false,
      },
    });
    expect(await scenario.storedMessages()).toEqual([]);
    expect(scenario.coordinator.hasActiveExecutions()).toBe(false);
  });

  it("gives the earlier turns to a new provider session only", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [answer, answer, answer],
    });
    await scenario.run();
    const resumed = await scenario.run(
      scenario.nextRequest({ input: { type: "text", text: "Second?" } }),
    );
    expect(resumed.request.conversationHistory).toBeUndefined();

    const moved = await scenario.run(
      scenario.nextRequest({ connectionId: await scenario.connect() }),
    );
    expect(moved.request.conversationHistory).toMatchObject([
      { role: "user", text: (captured.input as { text: string }).text },
      { role: "assistant" },
      { role: "user", text: "Second?" },
      { role: "assistant" },
    ]);
    const { input } = await scenario.storedExecution(moved.id);
    expect(input.conversationHistory).toEqual(
      moved.request.conversationHistory,
    );
    expect(scenario.processes[2].turnInputs[0]).toContain("Second?");
  });

  it("starts the next run of a session after the first one has cleaned up", async () => {
    const filesAtStart: Promise<string[]>[] = [];
    const scenario = await setupCoordinator(database, {
      turns: [undefined, answer],
      onProcessStart: async () => {
        filesAtStart.push(scenario.openFiles());
      },
    });
    const process = await scenario.start();
    const next = scenario.nextRequest();
    const created = scenario.create(next);
    answer(process);
    await created;
    await scenario.settle();
    expect((await scenario.storedExecution()).status).toBe("completed");
    expect((await scenario.storedExecution(next.executionId)).status).toBe(
      "completed",
    );
    // Only the home and the workspace of the run that starts.
    expect(
      (await Promise.all(filesAtStart)).map(({ length }) => length),
    ).toEqual([2, 2]);
    expect(
      scenario.log.filter((line) => /^(execution|process.start)/.test(line)),
    ).toEqual([
      "execution queued",
      "process.start",
      "execution checkpointing",
      "execution completed",
      "execution queued",
      "process.start",
      "execution checkpointing",
      "execution completed",
    ]);
    const [session, ...others] = await scenario.storedSessions();
    expect(others).toEqual([]);
    expect(session.generation).toBe(2);
  });
});

describe("ExecutionCoordinator conversation restart", () => {
  it("checks the checkpoint, stops the active run and then restarts", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [answer, undefined, answer],
    });
    await scenario.run();
    const replaced = scenario.nextRequest();
    await scenario.start(replaced);
    const before = scenario.log.length;
    const restart = scenario.nextRequest({
      conversationRestart: { messageId: messageOf(replaced) },
    });
    await scenario.create(restart);
    await scenario.settle();
    expect(
      scenario.log
        .slice(before)
        .filter((line) => /^(execution|process|restart|session)/.test(line)),
    ).toEqual([
      "process.stop",
      "process.cancel",
      "process.end",
      "execution cancelled",
      "session released",
      "restart_ai_runtime_conversation",
      "process.start",
      "process.cancel",
      "process.end",
      "execution checkpointing",
      "execution completed",
    ]);
    // Codex continues from the state that the first run saved.
    expect(
      scenario.processes[2].received.map(({ method }) => method),
    ).toContain("thread/resume");
    expect((await scenario.storedMessages()).map(({ id }) => id)).toEqual([
      messageOf(scenario.request),
      `${scenario.request.executionId}:assistant`,
      messageOf(restart),
      `${restart.executionId}:assistant`,
    ]);
  });

  it("sends the earlier turns when no checkpoint exists", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [answer, answer, answer],
    });
    await scenario.run();
    const second = scenario.nextRequest({
      input: { type: "text", text: "Second?" },
    });
    await scenario.run(second);
    // The new account has no checkpoint of the chat.
    const restarted = await scenario.run(
      scenario.nextRequest({
        connectionId: await scenario.connect(),
        conversationRestart: { messageId: messageOf(second) },
      }),
    );
    expect(restarted.request.conversationHistory).toMatchObject([
      { role: "user", text: (captured.input as { text: string }).text },
      { role: "assistant" },
    ]);
  });

  it("keeps the active run when the checkpoint cannot be restored", async () => {
    const scenario = await setupCoordinator(database, { turns: [answer] });
    await scenario.run();
    const active = scenario.nextRequest();
    const process = await scenario.start(active);
    const restart = () =>
      scenario.create(
        scenario.nextRequest({
          conversationRestart: { messageId: messageOf(active) },
        }),
      );
    const states = new Map(scenario.savedStates);
    scenario.savedStates.clear();
    await expect(restart()).rejects.toThrow("Object not found");
    for (const [key, state] of states) scenario.savedStates.set(key, state);

    await database.query(
      "update public.ai_runtime_session_checkpoints set runtime_version = 'old' where user_id = $1",
      [scenario.userId],
    );
    await expect(restart()).rejects.toThrow(
      "Provider restart checkpoint is incompatible with the current runtime or adapter",
    );
    expect(process.stops).toBe(0);
    answer(process);
    await scenario.settle();
    expect((await scenario.storedExecution(active.executionId)).status).toBe(
      "completed",
    );
  });

  it("returns the first execution for a repeated restart and refuses a different one", async () => {
    const scenario = await setupCoordinator(database, {
      turns: [answer, answer, answer],
    });
    await scenario.run();
    const restartOf = (request: AiExecutionRequest) =>
      scenario.nextRequest({
        conversationRestart: { messageId: messageOf(request) },
      });
    const restart = restartOf(scenario.request);
    await scenario.run(restart);
    expect((await scenario.run(restart)).id).toBe(restart.executionId);
    expect(scenario.launches).toHaveLength(2);
    await expect(
      scenario.create({ ...restart, input: { type: "text", text: "Other" } }),
    ).rejects.toThrow("Execution ID was already used for a different request");

    // Another replica makes the same restart first.
    const capacity = limitedCapacity(1);
    const raced = restartOf(restart);
    const other = await setupCoordinator(database, {
      stored: scenario,
      capacity,
      send: async (request) => {
        if (request.url.endsWith("/restart_ai_runtime_conversation"))
          await scenario.run(raced);
        return database.answer(request);
      },
    });
    expect((await other.run(raced)).id).toBe(raced.executionId);
    expect(scenario.launches).toHaveLength(3);
    expect(other.launches).toEqual([]);
    expect(capacity.snapshot().activeExecutions).toBe(0);
  });
});
