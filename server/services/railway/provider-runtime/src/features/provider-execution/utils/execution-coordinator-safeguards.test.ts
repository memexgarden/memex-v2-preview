import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiExecution, AiExecutionEventPayload } from "../../core/types";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import {
  chatCapture,
  setupCoordinator,
  toolFreeRequest,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";

const { request, validAnswer } = chatCapture;
const answer = (process: ScriptedProcess) => process.answer(validAnswer);
const taggingRequest = toolFreeRequest({
  taskKind: "auto_tagging",
  toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
});
const delays = vi.hoisted(() => [] as number[]);
// Records each retry delay and does not wait for it.
vi.mock("node:timers/promises", () => ({
  setTimeout: async (
    milliseconds: number,
    _value: unknown,
    options: { signal: AbortSignal },
  ) => {
    options.signal.throwIfAborted();
    delays.push(milliseconds);
  },
}));

beforeEach(() => {
  delays.length = 0;
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("ExecutionCoordinator admission safeguards", () => {
  it("saves nothing for a run that a shutdown overtakes", async () => {
    const admission = setupCoordinator({
      storage: {
        resolveSession: () => {
          void runRuntimeEffect(admission.coordinator.shutdown());
          return admission.session;
        },
      },
    });
    await expect(admission.create()).rejects.toThrow(
      "Provider runtime is shutting down",
    );
    expect(admission.log).not.toContain("storage.createExecution");

    const restart = setupCoordinator({
      request: toolFreeRequest({
        conversationRestart: { messageId: "message-1" },
      }),
      storage: {
        resolveConversationRestart: () => {
          void runRuntimeEffect(restart.coordinator.shutdown());
          return { conversationRevision: 1 };
        },
      },
    });
    await expect(restart.create()).rejects.toThrow(
      "Provider runtime is shutting down",
    );
    expect(restart.log).not.toContain("storage.restartConversation");
  });

  it("stops the old provider's run when a chat moves to another connection", async () => {
    let threadConnection: string | undefined;
    const scenario = setupCoordinator({
      turns: [undefined!, answer],
      storage: { getThreadSessionConnectionId: () => threadConnection },
    });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    threadConnection = "old-connection";
    const before = scenario.log.length;
    await scenario.create(toolFreeRequest({ executionId: "run-2" }));
    const log = scenario.log.slice(before);
    expect(log.indexOf("process.cancel")).toBeGreaterThan(-1);
    expect(log.indexOf("process.cancel")).toBeLessThan(
      log.indexOf("storage.resolveSession"),
    );
    await scenario.settle();
  });
});

describe("ExecutionCoordinator run safeguards", () => {
  it("gives the provider the sources of the request", async () => {
    const scenario = setupCoordinator({ turns: [answer] });
    await scenario.run();
    const { execution } = scenario.processes[0].context;
    expect(request.sourcePackets.length).toBeGreaterThan(0);
    expect(execution.request.sourcePackets).toEqual(request.sourcePackets);
  });

  it("stops a process that was still starting when the user stopped the run", async () => {
    const scenario = setupCoordinator({
      storage: { getExecution: () => ({ status: "running" }) },
      onProcessStart: () =>
        runRuntimeEffect(
          scenario.coordinator.cancel(
            scenario.request.userId,
            scenario.request.executionId,
          ),
        ),
    });
    await scenario.run();
    expect(scenario.processes[0].written).toEqual([{ cancel: true }]);
    expect(scenario.lastCall("updateExecution")?.status).toBe("cancelled");
  });

  it("saves an approval request before clients see it", async () => {
    let sequence = 0;
    let seenBeforeSave: boolean | undefined;
    const scenario = setupCoordinator({
      storage: {
        appendEvent: (params: {
          execution: AiExecution;
          payload: AiExecutionEventPayload;
        }) => {
          if (params.payload.type === "approval_requested") {
            seenBeforeSave = scenario.live.some(
              (event) => event.type === "approval_requested",
            );
          }
          sequence += 1;
          return {
            sequence,
            executionId: params.execution.id,
            ...params.payload,
          };
        },
      },
      turns: [
        (process) => {
          process.events({
            type: "approval_requested",
            approval: { id: "approval-1" },
          } as never);
          process.answer(validAnswer);
        },
      ],
    });
    await scenario.run();
    expect(seenBeforeSave).toBe(false);
    expect(scenario.live.some((e) => e.type === "approval_requested")).toBe(
      true,
    );
  });

  it("asks for a repair only once", async () => {
    const prepareFollowUpTurn = vi.fn((text: string) => ({ repair: text }));
    const rejected = `Wrong.{{content:${request.sourcePackets[0].id}}}`;
    const scenario = setupCoordinator({
      protocol: { prepareFollowUpTurn },
      turns: [
        async (process) => {
          process.answer(rejected);
          await expect.poll(() => process.written.length).toBe(1);
          process.answer(rejected);
        },
      ],
    });
    await scenario.run();
    expect(prepareFollowUpTurn).toHaveBeenCalledOnce();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: { code: "invalid_result" },
    });
  });

  it("does not save a checkpoint that the provider cannot resume", async () => {
    const scenario = setupCoordinator({
      session: { nativeSessionId: undefined },
      turns: [
        (process) =>
          process.frame({
            events: [
              {
                type: "message_completed",
                messageId: "answer",
                text: validAnswer,
              },
            ],
            terminalStatus: "completed",
          }),
      ],
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await scenario.run();
    expect(scenario.log).not.toContain("storage.commitCheckpoint");
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: {
        message: "Provider checkpoint is missing its native session ID",
      },
    });
  });

  it("reports a disconnect and not the error that it caused", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const scenario = setupCoordinator({
      turns: [answer],
      storage: {
        commitCheckpoint: () => {
          scenario.coordinator.cancelConnection(
            scenario.request.userId,
            scenario.request.connectionId,
          );
          throw new Error("generation changed");
        },
      },
    });
    await scenario.run();
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "interrupted",
      error: { code: "connection_revoked" },
    });
  });

  it("keeps the outcome when closing the credential reports an expired login", async () => {
    const report = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    const run = async (message: string) => {
      const scenario = setupCoordinator({
        authMode: "subscription",
        turns: [answer],
        closeCredential: async () => {
          throw new Error(message);
        },
      });
      await scenario.run();
      expect(scenario.lastCall("updateExecution")?.status).toBe("completed");
    };
    await run("oauth token expired");
    expect(report).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalledWith(
      "[provider-runtime] credential_cleanup_authentication_failed",
      expect.anything(),
    );
    await run("disk is full");
    expect(report).toHaveBeenCalledWith(
      "Provider execution lifecycle failed",
      expect.objectContaining({ error: "disk is full" }),
    );
  });
});

describe("ExecutionCoordinator retry safeguards", () => {
  it("retries a rate limit three times, with a longer wait each time", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const limited = (process: ScriptedProcess) => {
      process.line("stderr", "rate limit exceeded");
      process.end(1);
    };
    const scenario = setupCoordinator({
      request: taggingRequest,
      turns: Array.from({ length: 6 }, () => limited),
    });
    await scenario.run();
    expect(delays).toEqual([5_000, 10_000, 20_000]);
    expect(scenario.processes).toHaveLength(4);
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "waiting_for_quota",
      error: { code: "rate_limited", retryable: true },
    });
  });

  it("does not run a task again after its answer was published", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const scenario = setupCoordinator({
      request: taggingRequest,
      turns: Array.from({ length: 6 }, () => answer),
      storage: {
        commitCheckpoint: () => {
          throw new Error("429 rate limit");
        },
      },
    });
    await scenario.run();
    expect(scenario.processes).toHaveLength(1);
    expect(delays).toEqual([]);
  });
});
