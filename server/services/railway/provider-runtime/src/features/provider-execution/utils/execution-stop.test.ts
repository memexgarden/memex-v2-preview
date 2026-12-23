import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Exit, Scope } from "effect";
import {
  createRuntimeScope,
  runRuntimeEffect,
} from "../../core/utils/runtime-scope";
import {
  chatCapture,
  setupCoordinator,
  toolFreeRequest,
  type ScriptedProcess,
} from "./test-execution-coordinator-scenario";

const { request, validAnswer } = chatCapture;

const rateLimited = (process: ScriptedProcess) => {
  process.line("stderr", "rate limit exceeded");
  process.end(1);
};

/** A run that waits for the delay after a rate limit. */
async function waitForRetry(turns: ((process: ScriptedProcess) => void)[]) {
  const scenario = setupCoordinator({
    request: toolFreeRequest({
      taskKind: "auto_tagging",
      toolPolicy: { approval: "provider_default", deniedToolNames: ["*"] },
    }),
    storage: { getExecution: () => ({ status: "running" }) },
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
  return scenario;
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
    const scenario = setupCoordinator({
      onProcessStart: () => processStart.promise,
      storage: {
        getExecution: async () => {
          await statusRead.promise;
          return { status: "running" };
        },
      },
    });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await expect.poll(() => scenario.log).toContain("process.start");

    const stopped = runRuntimeEffect(
      scenario.coordinator.cancel(userId, executionId),
    );
    await expect.poll(() => scenario.log).toContain("storage.getExecution");
    processStart.resolve();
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
    expect(process.written).toEqual([]);

    statusRead.resolve();
    await stopped;
    expect(process.written).toEqual([{ cancel: true }]);
    process.end(1);
    await scenario.settle();
    expect(scenario.lastCall("updateExecution")?.status).toBe("cancelled");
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
    expect(scenario.processes).toHaveLength(1);
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "cancelled",
      error: { code: "cancelled" },
    });
    expect(
      scenario.live.filter((event) => event.type === "error"),
    ).toHaveLength(1);
  });

  it("does not start a citation repair after the answer", async () => {
    const prepareFollowUpTurn = vi.fn((text: string) => ({ repair: text }));
    const rejected = `Wrong.{{content:${request.sourcePackets[0].id}}}`;
    const scenario = setupCoordinator({ protocol: { prepareFollowUpTurn } });
    const { userId, executionId } = scenario.request;
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const [process] = scenario.processes;
    await runRuntimeEffect(scenario.coordinator.cancel(userId, executionId));
    process.answer(rejected);
    await scenario.settle();
    expect(prepareFollowUpTurn).not.toHaveBeenCalled();
    expect(process.written).toEqual([{ cancel: true }]);
    expect(scenario.lastCall("updateExecution")?.status).toBe("cancelled");
  });
});

describe("Shutdown of a provider run", () => {
  it("ends the wait after a rate limit and reports the run once", async () => {
    const scenario = await waitForRetry([
      rateLimited,
      (process) => process.answer(validAnswer),
    ]);
    await runRuntimeEffect(scenario.coordinator.shutdown());
    expect(scenario.processes).toHaveLength(1);
    expect(scenario.lastCall("updateExecution")).toMatchObject({
      status: "failed",
      error: { message: "Provider runtime is shutting down", retryable: true },
    });
    expect(
      scenario.live.filter((event) => event.type === "error"),
    ).toHaveLength(1);
  });

  it("stops the provider before it saves the chat of an interrupted run", async () => {
    const processScope = createRuntimeScope();
    const scenario = setupCoordinator({ processScope });
    await scenario.create();
    await expect.poll(() => scenario.processes.length).toBe(1);
    const before = scenario.log.length;
    await runRuntimeEffect(Scope.close(processScope, Exit.void));
    await scenario.settle();
    expect(scenario.log.slice(before)).toEqual([
      "process.cancel",
      "storage.persistChatExecution final",
      "storage.releaseSessionLease",
      "workspace.dispose",
      "home.dispose",
    ]);
  });
});
