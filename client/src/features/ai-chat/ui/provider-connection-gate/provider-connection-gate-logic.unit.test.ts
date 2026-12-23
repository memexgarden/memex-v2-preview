import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { AiRuntimeSubscriptionCeremony } from "@/features/ai-runtime/services/types";
import {
  ProviderConnectionGateLogic,
  type ProviderConnectionGateLogicIdentityDependencies,
} from "./provider-connection-gate-logic";

const CEREMONY: AiRuntimeSubscriptionCeremony = {
  id: "ceremony-1",
  provider: "claude",
  status: "waiting_for_user",
  createdAt: "2026-12-22T09:00:00.000Z",
  updatedAt: "2026-12-22T09:00:00.000Z",
};

/** Lets the async work that follows a settled call run to its end. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setup() {
  const started = Promise.withResolvers<AiRuntimeSubscriptionCeremony>();
  const codeSubmission = Promise.withResolvers<void>();
  const streamEnd = Promise.withResolvers<void>();
  const apiKeySave = Promise.withResolvers<void>();
  const aiExecutions = {
    startSubscription: vi.fn(() => started.promise),
    async *streamSubscription(id: string, options?: { signal?: AbortSignal }) {
      streamedIds.push(id);
      streamSignals.push(options?.signal);
      yield CEREMONY;
      await streamEnd.promise;
      yield { ...CEREMONY, status: "completed" as const };
    },
    submitSubscriptionCode: vi.fn(() => codeSubmission.promise),
    cancelSubscription: vi.fn(async (_id: string) => {}),
    createApiKeyConnection: vi.fn(() => apiKeySave.promise),
  };
  const onConnected = vi.fn(async () => {});
  const streamedIds: string[] = [];
  const streamSignals: (AbortSignal | undefined)[] = [];
  const reportedContexts: (string | undefined)[] = [];
  const bgModules = {
    aiExecutions,
    errorHandling: {
      events: {
        emitDetached: (event: { options?: { context?: string } }) =>
          reportedContexts.push(event.options?.context),
      },
    },
  } as unknown as ProviderConnectionGateLogicIdentityDependencies["bgModules"];
  const logic = new ProviderConnectionGateLogic({
    bgModules,
    services: {} as ProviderConnectionGateLogicIdentityDependencies["services"],
    initialInputs: { onConnected },
  });
  await logic.initialize();
  onTestFinished(async () => {
    streamEnd.resolve();
    await logic.cleanup();
  });
  return {
    logic,
    aiExecutions,
    started,
    codeSubmission,
    streamEnd,
    onConnected,
    streamedIds,
    streamSignals,
    apiKeySave,
    reportedContexts,
  };
}

describe("ProviderConnectionGateLogic when the gate closes", () => {
  it("follows the sign-in that it started", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();

    expect(test.streamedIds).toEqual([CEREMONY.id]);
    expect(test.logic.state.ceremonies.claude).toEqual(CEREMONY);
  });

  it("connects when the sign-in completes", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    test.streamEnd.resolve();
    await flush();

    expect(test.logic.state.ceremonies.claude?.status).toBe("completed");
    expect(test.onConnected).toHaveBeenCalledOnce();
    expect(test.logic.state.connectionState).toBe("success");
  });

  it("ignores a sign-in that completes after the gate closed and opened again", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    await test.logic.cleanup();
    await test.logic.initialize();
    const ceremonies = test.logic.state.ceremonies;
    test.streamEnd.resolve();
    await flush();

    expect(test.logic.state.ceremonies).toEqual(ceremonies);
    expect(test.onConnected).not.toHaveBeenCalled();
  });

  it("cancels a sign-in that starts after the gate closed and opened again", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    await test.logic.cleanup();
    await test.logic.initialize();
    test.started.resolve(CEREMONY);
    await flush();

    expect(test.aiExecutions.cancelSubscription).toHaveBeenCalledWith(
      CEREMONY.id,
    );
    expect(test.streamedIds).toEqual([]);
  });

  it("reports a failed cancellation of the sign-in that the close cancels", async () => {
    const test = await setup();
    test.aiExecutions.cancelSubscription.mockRejectedValue(
      new Error("Cancel refused"),
    );
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    await test.logic.cleanup();

    expect(test.reportedContexts).toEqual([
      "provider-connection-gate:cancel-subscription",
    ]);
  });

  it("reports a failed authorization code after the gate closed", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    test.logic.setAuthorizationCode("code-1");
    const submitting = test.logic.submitAuthorizationCode();
    await test.logic.cleanup();
    test.codeSubmission.reject(new Error("Code refused"));
    await submitting;

    expect(test.reportedContexts).toEqual([
      "provider-connection-gate:submit-authorization-code",
    ]);
  });

  it("closes the update stream of the first sign-in when the gate closes and a second one starts", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    await test.logic.cleanup();
    await test.logic.initialize();
    test.logic.chooseSubscription("claude");
    await flush();

    expect(test.streamSignals.map((signal) => signal?.aborted)).toEqual([
      true,
      false,
    ]);
  });

  it("closes the update stream when another attempt replaces the sign-in", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    test.logic.chooseApiKey("claude");

    expect(test.streamSignals.map((signal) => signal?.aborted)).toEqual([true]);
  });

  it("reports no error of an update stream that the close ended", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    await test.logic.cleanup();
    test.streamEnd.reject(new DOMException("Aborted", "AbortError"));
    await flush();

    expect(test.reportedContexts).toEqual([]);
    expect(test.aiExecutions.cancelSubscription).toHaveBeenCalledOnce();
  });

  it("reports a failed key save once after the gate closed", async () => {
    const test = await setup();
    test.logic.setApiKeyDraft("claude", "key-1");
    const connecting = test.logic.connectApiKey("claude");
    await test.logic.cleanup();
    test.apiKeySave.reject(new Error("The key could not be saved"));
    await connecting;

    expect(test.aiExecutions.createApiKeyConnection).toHaveBeenCalledOnce();
    expect(test.onConnected).not.toHaveBeenCalled();
    expect(test.reportedContexts).toEqual([
      "provider-connection-gate:connect-api-key",
    ]);
  });

  it("reports a failed sign-in start once after the gate closed", async () => {
    const test = await setup();
    test.logic.chooseSubscription("claude");
    await test.logic.cleanup();
    test.started.reject(new Error("The sign-in could not start"));
    await flush();

    expect(test.reportedContexts).toEqual([
      "provider-connection-gate:connect-subscription",
    ]);
  });
});
