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

async function setup({
  ceremony = CEREMONY,
  copyText = async () => {},
}: {
  ceremony?: AiRuntimeSubscriptionCeremony;
  copyText?: (text: string) => Promise<void>;
} = {}) {
  const started = Promise.withResolvers<AiRuntimeSubscriptionCeremony>();
  const codeSubmission = Promise.withResolvers<void>();
  const streamEnd = Promise.withResolvers<void>();
  const aiExecutions = {
    startSubscription: vi.fn(() => started.promise),
    async *streamSubscription(id: string) {
      streamedIds.push(id);
      yield ceremony;
      await streamEnd.promise;
      yield { ...ceremony, status: "completed" as const };
    },
    submitSubscriptionCode: vi.fn(() => codeSubmission.promise),
    cancelSubscription: vi.fn(async (_id: string) => {}),
  };
  const onConnected = vi.fn(async () => {});
  const streamedIds: string[] = [];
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
    services: {
      clipboard: { copyText },
    } as unknown as ProviderConnectionGateLogicIdentityDependencies["services"],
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

  it("reports a cancellation that fails after the gate closed", async () => {
    const test = await setup();
    const cancellation = Promise.withResolvers<void>();
    test.aiExecutions.cancelSubscription.mockReturnValue(cancellation.promise);
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    test.logic.resetConnection();
    await test.logic.cleanup();
    cancellation.reject(new Error("Cancel refused"));
    await flush();

    expect(test.reportedContexts).toEqual([
      "provider-connection-gate:cancel-subscription",
    ]);
  });

  it("cancels a sign-in once when the gate opens again during its cancellation", async () => {
    const test = await setup();
    const cancellation = Promise.withResolvers<void>();
    test.aiExecutions.cancelSubscription.mockReturnValue(cancellation.promise);
    test.logic.chooseSubscription("claude");
    test.started.resolve(CEREMONY);
    await flush();
    test.logic.resetConnection();
    await test.logic.cleanup();
    await test.logic.initialize();
    test.logic.resetConnection();
    cancellation.reject(new Error("Cancel refused"));
    await flush();

    expect(test.aiExecutions.cancelSubscription).toHaveBeenCalledOnce();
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
});

describe("ProviderConnectionGateLogic sign-in tab", () => {
  const ceremony: AiRuntimeSubscriptionCeremony = {
    ...CEREMONY,
    provider: "codex",
    userCode: "ABCD-1234",
    verificationUrl: "https://auth.openai.com/codex/device",
  };

  async function openTab({
    isBlocked = false,
    copyText,
  }: {
    isBlocked?: boolean;
    copyText: () => Promise<void>;
  }) {
    const visits: string[] = [];
    const tab = {
      opener: {},
      location: { replace: (url: string) => visits.push(url) },
      close: () => visits.push("closed"),
    };
    vi.stubGlobal("window", {
      open: (url: string) => {
        visits.push(url);
        return isBlocked ? null : tab;
      },
    });
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const { logic, started } = await setup({ ceremony, copyText });
    logic.chooseSubscription("codex");
    started.resolve(ceremony);
    await flush();
    const opening = logic.openSubscriptionSignIn("codex");
    // A browser blocks a tab that opens after the click ended.
    expect(visits).toEqual(["about:blank"]);
    return { logic, opening, visits };
  }

  it("opens the tab within the click and shows the page after the copy", async () => {
    const copied = Promise.withResolvers<void>();
    const { logic, opening, visits } = await openTab({
      copyText: () => copied.promise,
    });
    await flush();
    expect(visits).toEqual(["about:blank"]);

    copied.resolve();
    await opening;

    expect(visits).toEqual(["about:blank", ceremony.verificationUrl]);
    expect(logic.state.isSubscriptionSignInOpen).toBe(true);
  });

  it("closes the tab when another sign-in started during the copy", async () => {
    const copied = Promise.withResolvers<void>();
    const { logic, opening, visits } = await openTab({
      copyText: () => copied.promise,
    });
    logic.resetConnection();
    copied.resolve();
    await opening;

    expect(visits).toEqual(["about:blank", "closed"]);
    expect(logic.state.error).toBeNull();
  });

  it.each([
    {
      name: "the code could not be copied",
      isBlocked: false,
      copyText: async () => {
        throw new Error("Clipboard refused");
      },
      visits: ["about:blank", "closed"],
      error:
        "The code could not be copied automatically. Copy the code above, then try again.",
    },
    {
      name: "the browser blocked the tab",
      isBlocked: true,
      copyText: async () => {},
      visits: ["about:blank"],
      error: "Allow pop-ups for Memex, then press Continue again.",
    },
  ])(
    "shows what to do when $name",
    async ({ isBlocked, copyText, ...expected }) => {
      const { logic, opening, visits } = await openTab({ isBlocked, copyText });
      await opening;

      expect(visits).toEqual(expected.visits);
      expect(logic.state.error).toBe(expected.error);
      expect(logic.state.isSubscriptionSignInOpen).toBe(false);
    },
  );
});

describe("ProviderConnectionGateLogic for one provider", () => {
  it.each([
    ["openrouter", "openrouter", "api_key"],
    ["claude", null, null],
  ] as const)(
    "opens the key field at once only when %s has no subscription",
    (defaultProvider, expandedProvider, connectionMethod) => {
      const logic = new ProviderConnectionGateLogic({
        bgModules:
          {} as ProviderConnectionGateLogicIdentityDependencies["bgModules"],
        services:
          {} as ProviderConnectionGateLogicIdentityDependencies["services"],
        initialInputs: { defaultProvider, onConnected: async () => {} },
      });

      expect(logic.state).toMatchObject({ expandedProvider, connectionMethod });
    },
  );
});
