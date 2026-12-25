import { afterEach, describe, expect, it, vi } from "vitest";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import type { AiExecution } from "../../core/types";
import { CodexProtocolSession } from "../../provider-adapters/adapters/codex-app-server-adapter";
import type { ProviderLaunchContext } from "../../provider-adapters/types";
import { recordedCodexAnswer } from "../../provider-adapters/utils/test-codex-capture";
import { ExecutionCapacity } from "./execution-capacity";
import {
  chatCapture,
  setupCoordinator,
  toolFreeRequest,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";

const { validAnswer } = chatCapture;
const answer = (process: ScriptedProcess) => process.answer(validAnswer);
const history = [{ role: "user" as const, text: "Earlier question" }];
const restartRequest = toolFreeRequest({
  conversationRestart: { messageId: "message-1", expectedRevision: 1 },
});
const checkpoint = {
  executionId: "execution-0",
  stateBundleId: "bundles/1",
  stateBundleChecksum: "checksum-1",
  stateGeneration: 1,
  workspaceId: "workspace-1",
  runtimeVersion: "runtime-1",
  adapterVersion: "adapter-1",
  capabilities: { provider: "codex", sessionStateMode: "encrypted_bundle" },
};

function limitedCapacity(maxConcurrentExecutions: number) {
  return new ExecutionCapacity({
    maxConcurrentExecutions,
    maxConcurrentExecutionsPerUser: maxConcurrentExecutions,
    maxConcurrentSummariesPerUser: maxConcurrentExecutions,
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ExecutionCoordinator admission", () => {
  it("refuses requests that the connection or the caller does not allow", async () => {
    const refusal = async (
      options: Parameters<typeof setupCoordinator>[0],
      userId?: string,
    ) => {
      const scenario = setupCoordinator(options);
      const error = await scenario.coordinator
        .create(userId ?? scenario.request.userId, scenario.request)
        .catch((reason: Error) => reason.message);
      expect(scenario.processes).toHaveLength(0);
      expect(scenario.coordinator.hasActiveExecutions()).toBe(false);
      return error;
    };
    await expect(refusal({}, "other-user")).resolves.toBe(
      "Execution user id or task kind mismatch",
    );
    await expect(
      refusal({ connection: { userId: "other-user" } }),
    ).resolves.toBe("Execution credential account mismatch");
    await expect(
      refusal({ connection: { status: "reauthentication_required" } }),
    ).resolves.toBe("Runtime connection requires authentication");
    await expect(
      refusal({
        request: toolFreeRequest({
          conversationRestart: { messageId: "message-1" },
          sessionBindingId: "session-1",
        }),
      }),
    ).resolves.toBe(
      "Conversation restart requires a chat thread and a message target",
    );
    await expect(
      refusal({
        request: toolFreeRequest({
          metadata: { restartProviderSession: true },
        }),
      }),
    ).resolves.toBe("Provider session restart requires a Memex thread ID");
  });

  it("refuses a run above the capacity and frees the capacity after each run or failure", async () => {
    const capacity = limitedCapacity(1);
    const scenario = setupCoordinator({
      capacity,
      turns: [undefined!, answer],
    });
    await scenario.create();
    await expect(
      scenario.create(
        toolFreeRequest({ metadata: {}, taskKind: "auto_tagging" }),
      ),
    ).rejects.toThrow("Execution capacity is full; retry admission later");
    await expect.poll(() => scenario.processes.length).toBe(1);
    answer(scenario.processes[0]);
    await scenario.settle();
    expect(capacity.snapshot().activeExecutions).toBe(0);

    const failing = setupCoordinator({
      capacity,
      storage: {
        createExecution: () => {
          throw new Error("insert failed");
        },
      },
    });
    await expect(failing.create()).rejects.toThrow("insert failed");
    expect(capacity.snapshot().activeExecutions).toBe(0);
  });

  it("fails the execution when its message cannot be saved", async () => {
    const scenario = setupCoordinator({
      storage: {
        persistChatExecution: () => {
          throw new Error("message not saved");
        },
      },
    });
    await expect(scenario.create()).rejects.toThrow("message not saved");
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: {
        code: "internal_error",
        message: "message not saved",
        retryable: false,
      },
    });
    expect(scenario.coordinator.hasActiveExecutions()).toBe(false);
  });

  it("gives the earlier turns to a new provider session only", async () => {
    const storage = { listConversationTurns: () => history };
    const fresh = setupCoordinator({
      storage,
      session: { nativeSessionId: undefined },
      turns: [answer],
    });
    const created = await fresh.run();
    const sent = ({ processes: [process] }: typeof fresh) =>
      process.context.execution.request.conversationHistory;
    expect(sent(fresh)).toEqual(history);
    expect(fresh.lastCall("listConversationTurns")).toMatchObject({
      beforeMessageId: `${created.id}:user`,
    });
    expect(created.request).toMatchObject({
      sessionBindingId: "session-1",
      metadata: { conversationRevision: 1 },
    });
    const resumed = setupCoordinator({ storage, turns: [answer] });
    await resumed.run();
    expect(sent(resumed)).toBeUndefined();
  });

  it("starts the next run of a session after the first one has cleaned up", async () => {
    const scenario = setupCoordinator({ turns: [undefined!, answer] });
    await scenario.create();
    const next = scenario.create(toolFreeRequest({ executionId: "run-2" }));
    await expect.poll(() => scenario.processes.length).toBe(1);
    answer(scenario.processes[0]);
    await next;
    await scenario.settle();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      executionId: "run-2",
      status: "completed",
    });
    expect(
      scenario.log.filter((entry) =>
        /^(storage\.(resolveSession|createExecution)|process\.start|home\.dispose)/.test(
          entry,
        ),
      ),
    ).toMatchInlineSnapshot(`
      [
        "storage.resolveSession",
        "storage.createExecution",
        "storage.resolveSession",
        "process.start",
        "home.dispose",
        "storage.resolveSession",
        "storage.createExecution",
        "process.start",
        "home.dispose",
      ]
    `);
  });
});

describe("ExecutionCoordinator conversation restart", () => {
  it("checks the checkpoint, stops the active run and then restarts", async () => {
    const scenario = setupCoordinator({
      turns: [undefined!, answer],
      storage: {
        resolveConversationRestart: () => ({
          currentSessionId: "session-1",
          conversationRevision: 1,
          checkpoint,
        }),
      },
    });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const before = scenario.log.length;
    await scenario.create({ ...restartRequest, executionId: "run-2" });
    await scenario.settle();
    expect(scenario.log.slice(before)).toMatchInlineSnapshot(`
      [
        "storage.getConnection",
        "storage.getExecutionIfExists",
        "storage.resolveConversationRestart",
        "home.acquire",
        "home.dispose",
        "process.write {"cancel":true}",
        "process.cancel",
        "storage.listCancelledExecutions",
        "storage.updateExecution cancelled",
        "event error",
        "storage.persistChatExecution final",
        "chat.index",
        "storage.releaseSessionLease",
        "workspace.dispose",
        "home.dispose",
        "storage.restartConversation",
        "storage.persistChatExecution initial",
        "chat.index",
        "storage.startExecutionAttempt",
        "storage.renewSessionLease",
        "event status running",
        "home.acquire",
        "workspace.acquire",
        "storage.getAuthorizedConnectionOwners",
        "process.start",
        "process.cancel",
        "event message_delta",
        "event citation",
        "event citation",
        "event citation",
        "event citation",
        "event citation",
        "event message_completed",
        "home.capture 3 without -",
        "storage.commitCheckpoint",
        "event checkpoint_created",
        "storage.persistChatExecution final",
        "chat.index",
        "event completed",
        "storage.updateExecution completed",
        "workspace.dispose",
        "home.dispose",
      ]
    `);
  });

  it("sends the earlier turns when no checkpoint exists", async () => {
    const scenario = setupCoordinator({
      request: restartRequest,
      turns: [answer],
      storage: {
        resolveConversationRestart: () => ({ conversationRevision: 1 }),
        listConversationTurns: () => history,
      },
    });
    const execution = await scenario.run();
    expect(execution.request.conversationHistory).toEqual(history);
    expect(scenario.lastCall("listConversationTurns")).toMatchObject({
      beforeMessageId: "message-1",
    });
  });

  it("refuses a checkpoint of another runtime version", async () => {
    const attempt = (overrides: object) =>
      setupCoordinator({
        request: restartRequest,
        storage: {
          resolveConversationRestart: () => ({
            conversationRevision: 1,
            checkpoint: { ...checkpoint, ...overrides },
          }),
        },
      }).create();
    await expect(attempt({ runtimeVersion: "runtime-0" })).rejects.toThrow(
      "The provider cannot restore this conversation checkpoint",
    );
    await expect(attempt({ stateBundleId: undefined })).rejects.toThrow(
      "The conversation checkpoint has no native state bundle",
    );
  });

  it("returns the first execution for a repeated restart and refuses a different one", async () => {
    const existing = {
      id: restartRequest.executionId,
      connectionId: restartRequest.connectionId,
      taskKind: "chat",
      request: restartRequest,
    } as AiExecution;
    const storage = { getExecutionIfExists: () => existing };
    const repeated = setupCoordinator({ request: restartRequest, storage });
    await expect(repeated.create()).resolves.toBe(existing);
    const changed = setupCoordinator({
      storage,
      request: { ...restartRequest, input: { type: "text", text: "Other" } },
    });
    await expect(changed.create()).rejects.toThrow(
      "Execution ID was already used for a different request",
    );

    const capacity = limitedCapacity(1);
    const raced = setupCoordinator({
      request: restartRequest,
      capacity,
      storage: {
        resolveConversationRestart: () => ({ conversationRevision: 1 }),
        restartConversation: () => ({ execution: existing, created: false }),
      },
    });
    await expect(raced.create()).resolves.toBe(existing);
    expect(raced.processes).toHaveLength(0);
    expect(capacity.snapshot().activeExecutions).toBe(0);
  });
});

describe("ExecutionCoordinator controls", () => {
  it("keeps the streamed text of a stopped run", async () => {
    const scenario = setupCoordinator();
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;
    process.events({
      type: "message_delta",
      messageId: "answer",
      text: "Started. ",
    });
    await expect
      .poll(() => scenario.live.some((e) => e.type === "message_delta"))
      .toBe(true);
    const { userId, executionId } = scenario.request;
    await runRuntimeEffect(scenario.coordinator.cancel(userId, executionId));
    expect(process.written).toEqual([{ cancel: true }]);
    process.end(1);
    await scenario.settle();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled", message: "Execution cancelled" },
    });
    expect(scenario.lastCall("persistChatExecution")?.assistantText).toMatch(
      /^Started\./,
    );
  });

  it("stops a run before its process starts, and refuses to stop a finished run", async () => {
    let status = "queued";
    const scenario = setupCoordinator({
      storage: { getExecution: () => ({ status }) },
    });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await runRuntimeEffect(scenario.coordinator.cancel(userId, executionId));
    await scenario.settle();
    expect(scenario.processes).toHaveLength(0);
    expect(scenario.lastCall("updateExecution")?.status).toBe("cancelled");
    status = "completed";
    await expect(
      runRuntimeEffect(scenario.coordinator.cancel(userId, executionId)),
    ).rejects.toThrow("Execution is already terminal");
  });

  it("ends a steering request when the run ends without an answer to it", async () => {
    const request = toolFreeRequest();
    const session = new CodexProtocolSession({
      execution: { request },
      session: {},
      connection: {},
    } as ProviderLaunchContext);
    session.handleFrame(recordedCodexAnswer("thread"));
    session.handleFrame(recordedCodexAnswer("turn"));
    const scenario = setupCoordinator({
      turns: [undefined!],
      protocol: {
        prepareSteer: (text) => session.prepareSteer(text),
        close: () => session.close(),
      },
    });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const steered = runRuntimeEffect(
      scenario.coordinator.steer(
        scenario.request.userId,
        scenario.request.executionId,
        "Shorter",
      ),
    );
    const failure = expect(steered).rejects.toThrow(
      "The run ended before Codex took the steering message",
    );
    await expect.poll(() => scenario.processes[0].written.length).toBe(1);
    answer(scenario.processes[0]);
    await failure;
    await scenario.settle();
    expect(scenario.live.map((event) => event.type)).not.toContain(
      "user_message",
    );
  });

  it("steers the active run of its owner", async () => {
    const scenario = setupCoordinator({ turns: [undefined!] });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const { userId, executionId } = scenario.request;
    await expect(
      runRuntimeEffect(
        scenario.coordinator.steer("other-user", executionId, "Shorter"),
      ),
    ).rejects.toThrow("Active execution not found");
    await runRuntimeEffect(
      scenario.coordinator.steer(userId, executionId, "Shorter"),
    );
    expect(scenario.processes[0].written).toEqual([{ steer: "Shorter" }]);
    expect(scenario.live.at(-1)).toMatchObject({
      type: "user_message",
      input: { type: "text", text: "Shorter" },
    });
    answer(scenario.processes[0]);
    await scenario.settle();
  });

  it("interrupts a run whose connection another replica disconnected", async () => {
    let connected = true;
    const scenario = setupCoordinator({
      turns: [undefined!],
      storage: {
        getAuthorizedConnectionOwners: () =>
          new Map(
            connected
              ? [[scenario.connection.id, scenario.connection.userId]]
              : [],
          ),
      },
    });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    connected = false;
    await scenario.settle();
    expect(scenario.signals[0].aborted).toBe(true);
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "interrupted",
      error: { code: "connection_revoked" },
    });
  });

  it("tolerates four failed connection checks and stops the run at the fifth", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    let failing = false;
    const scenario = setupCoordinator({
      turns: [undefined!],
      storage: {
        getAuthorizedConnectionOwners: () => {
          if (failing) throw new Error("timeout");
          return new Map([
            [scenario.connection.id, scenario.connection.userId],
          ]);
        },
      },
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await scenario.create();
    while (!scenario.processes.length) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    failing = true;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(scenario.signals[0].aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(scenario.signals[0].aborted).toBe(true);
    await scenario.settle();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: { message: "Could not verify provider connection" },
    });
  });

  it("stops the active processes at shutdown and refuses new runs", async () => {
    const scenario = setupCoordinator({ turns: [undefined!] });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const before = scenario.log.length;
    await runRuntimeEffect(scenario.coordinator.shutdown());
    expect(scenario.log.slice(before)).toMatchInlineSnapshot(`
      [
        "credential.shutdown",
        "process.cancel",
        "storage.listCancelledExecutions",
        "storage.updateExecution failed",
        "event error",
        "storage.persistChatExecution final",
        "chat.index",
        "storage.releaseSessionLease",
        "workspace.dispose",
        "home.dispose",
      ]
    `);
    await expect(scenario.create()).rejects.toThrow(
      "Provider runtime is shutting down",
    );
  });
});
