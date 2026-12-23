// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AuthPageLogicDependencies } from "./logic-types";
import { createAuthFormLogic, deferred } from "./test-auth-form-logic";

type PairingStatus = {
  status: "pending" | "waiting_for_user" | "completed" | "failed" | "expired";
  userCode?: string;
  verificationUrl?: string;
  codeSubmitted?: boolean;
  error?: string;
};

const WAITING: PairingStatus = {
  status: "waiting_for_user",
  userCode: "AB-12",
  verificationUrl: "https://provider.example.com/device",
};

function createLoginService() {
  return {
    resume: vi.fn(() => true),
    start: vi.fn((): Effect.Effect<PairingStatus, unknown> =>
      Effect.succeed(WAITING),
    ),
    getStatus: vi.fn((): Effect.Effect<PairingStatus, unknown> =>
      Effect.succeed(WAITING),
    ),
    submitCode: vi.fn((_code: string): Effect.Effect<PairingStatus, unknown> =>
      Effect.succeed(WAITING),
    ),
    complete: vi.fn(() => Effect.void),
    cancel: vi.fn((): Effect.Effect<void, unknown> => Effect.void),
    copyAndOpen: vi.fn(async () => {}),
    open: vi.fn(),
  };
}

type FormLogic = ReturnType<typeof createAuthFormLogic>["logic"];

const PROVIDERS = [
  {
    provider: "chatgpt",
    title: "ChatGPT",
    input: "chatgptLogin",
    pairing: "chatgptPairing",
    log: "Chatgpt login cancel failed",
    cancel: (logic: FormLogic) => logic.cancelChatgptLogin(),
  },
  {
    provider: "claude",
    title: "Claude",
    input: "claudeLogin",
    pairing: "claudePairing",
    log: "Claude login cancel failed",
    cancel: (logic: FormLogic) => logic.cancelClaudeLogin(),
  },
  {
    provider: "grok",
    title: "Grok",
    input: "grokLogin",
    pairing: "grokPairing",
    log: "Grok login cancel failed",
    cancel: (logic: FormLogic) => logic.cancelGrokLogin(),
  },
] as const;

const flush = () => vi.advanceTimersByTimeAsync(0);
const POLL_MS = 2000;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe.each(PROVIDERS)(
  "$title pairing",
  ({ provider, title, input, pairing, log, cancel }) => {
    const setup = (
      service = createLoginService(),
      extra: Partial<AuthPageLogicDependencies> = {},
    ) => ({
      service,
      ...createAuthFormLogic({ [input]: service, ...extra }),
    });

    it("shows the pending card before the first check of the redirect", () => {
      window.history.replaceState(null, "", `/#${provider}_login=token`);

      expect(setup().logic.state[pairing]).toEqual({ status: "pending" });
    });

    it("polls the status every two seconds until the login is complete", async () => {
      const { logic, service } = setup();

      await logic.initialize();
      await flush();
      expect(logic.state).toMatchObject({
        [pairing]: WAITING,
        isLoading: true,
        pendingOAuthProvider: provider,
        preflightStage: "ready",
        initializeState: "success",
      });

      await vi.advanceTimersByTimeAsync(POLL_MS - 1);
      expect(service.getStatus).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(service.getStatus).toHaveBeenCalledTimes(1);

      service.getStatus.mockReturnValueOnce(
        Effect.succeed({ status: "completed" }),
      );
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(service.complete).toHaveBeenCalledOnce();
      expect(logic.state.isLoading).toBe(true);

      await vi.advanceTimersByTimeAsync(POLL_MS * 5);
      expect(service.getStatus).toHaveBeenCalledTimes(2);
    });

    it("ends with the provider error, or with a default error", async () => {
      const service = createLoginService();
      service.start.mockReturnValueOnce(Effect.succeed({ status: "expired" }));
      const first = setup(service);
      await first.logic.initialize();
      await flush();
      expect(first.logic.state).toMatchObject({
        isLoading: false,
        error: `${title} sign-in ended. Go back and try again.`,
      });

      service.start.mockReturnValueOnce(
        Effect.succeed({ status: "failed", error: "No" }),
      );
      const second = setup(service);
      await second.logic.initialize();
      await flush();
      expect(second.logic.state.error).toBe("No");
      await vi.advanceTimersByTimeAsync(POLL_MS * 2);
      expect(service.getStatus).not.toHaveBeenCalled();
    });

    it("shows a failed card when a status request fails", async () => {
      const service = createLoginService();
      service.getStatus.mockReturnValueOnce(Effect.fail(new Error("Offline")));
      const { logic } = setup(service);

      await logic.initialize();
      await vi.advanceTimersByTimeAsync(POLL_MS);

      expect(logic.state).toMatchObject({
        [pairing]: { status: "failed" },
        isLoading: false,
        error: "Offline",
      });
    });

    it("shows a failed card and logs when a status request has a defect", async () => {
      const service = createLoginService();
      const defect = new Error("Bug");
      service.getStatus.mockReturnValueOnce(Effect.die(defect));
      const { logic, logger } = setup(service);

      await logic.initialize();
      await vi.advanceTimersByTimeAsync(POLL_MS);

      expect(logic.state).toMatchObject({
        [pairing]: { status: "failed" },
        isLoading: false,
        error: "Bug",
      });
      expect(logger.error).toHaveBeenCalledExactlyOnceWith(
        "Logic task failed with an unexpected defect",
        { task: "subscriptionLogin", error: defect },
      );
    });

    it("closes the card at once on cancel, and ignores the running request", async () => {
      const service = createLoginService();
      const status = deferred<PairingStatus>();
      service.getStatus.mockReturnValueOnce(
        Effect.promise(() => status.promise),
      );
      const { logic } = setup(service);
      await logic.initialize();
      await vi.advanceTimersByTimeAsync(POLL_MS);

      await cancel(logic);
      const closed = {
        [pairing]: null,
        isLoading: false,
        pendingOAuthProvider: null,
        error: null,
      };
      expect(logic.state).toMatchObject(closed);
      expect(service.cancel).toHaveBeenCalledOnce();

      status.resolve({ status: "completed" });
      await vi.advanceTimersByTimeAsync(POLL_MS * 2);
      expect(logic.state).toMatchObject(closed);
      expect(service.complete).not.toHaveBeenCalled();
      expect(service.getStatus).toHaveBeenCalledOnce();
    });

    it("stops the next poll on cancel", async () => {
      const { logic, service } = setup();
      await logic.initialize();
      await flush();

      await cancel(logic);
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(POLL_MS * 2);
      expect(service.getStatus).not.toHaveBeenCalled();
    });

    it("logs a failed cancel without an error on the page", async () => {
      const service = createLoginService();
      const failure = new Error("Offline");
      service.cancel.mockReturnValueOnce(Effect.fail(failure));
      const { logic, logger } = setup(service);
      await logic.initialize();

      await cancel(logic);
      await flush();

      expect(logger.error).toHaveBeenCalledExactlyOnceWith(log, {
        error: failure,
      });
      expect(logic.state.error).toBeNull();
    });

    it("sends a second cancel while the first one still runs", async () => {
      const service = createLoginService();
      service.cancel.mockReturnValueOnce(Effect.never);
      const { logic } = setup(service);
      await logic.initialize();
      await cancel(logic);

      await cancel(logic);

      expect(service.cancel).toHaveBeenCalledTimes(2);
    });

    it("stops polling when the page closes", async () => {
      const { logic, service } = setup();
      await logic.initialize();
      await flush();

      await logic.cleanup();

      expect(vi.getTimerCount()).toBe(0);
      expect(service.getStatus).not.toHaveBeenCalled();
      expect(service.cancel).not.toHaveBeenCalled();
    });

    it("does not complete a login whose status arrives after the page closes", async () => {
      const service = createLoginService();
      const status = deferred<PairingStatus>();
      service.start.mockReturnValueOnce(Effect.promise(() => status.promise));
      const { logic } = setup(service);
      await logic.initialize();

      await logic.cleanup();
      status.resolve({ status: "completed" });
      await flush();

      expect(service.complete).not.toHaveBeenCalled();
    });

    it("interrupts a running status read when the page closes", async () => {
      const service = createLoginService();
      let read: AbortSignal | undefined;
      service.getStatus.mockReturnValueOnce(
        Effect.promise((signal) => {
          read = signal;
          return new Promise<PairingStatus>(() => {});
        }),
      );
      const { logic } = setup(service);
      await logic.initialize();
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(read?.aborted).toBe(false);

      await logic.cleanup();
      await flush();
      expect(read?.aborted).toBe(true);
    });

    it("polls again after the same Logic restarts", async () => {
      const { logic, service } = setup();
      await logic.initialize();
      await logic.cleanup();
      await logic.initialize();

      await vi.advanceTimersByTimeAsync(POLL_MS);

      expect(service.start).toHaveBeenCalledTimes(2);
      expect(service.getStatus).toHaveBeenCalledOnce();
    });
  },
);

describe.each([
  {
    input: "chatgptLogin",
    copy: (logic: FormLogic) => logic.copyChatgptCodeAndOpen(),
  },
  {
    input: "grokLogin",
    copy: (logic: FormLogic) => logic.copyGrokCodeAndOpen(),
  },
] as const)("$input code copy", ({ input, copy }) => {
  it("copies the code and opens the provider page", async () => {
    const service = createLoginService();
    const { logic } = createAuthFormLogic({ [input]: service });
    await copy(logic);
    expect(service.copyAndOpen).not.toHaveBeenCalled();

    await logic.initialize();
    await flush();
    await copy(logic);

    expect(service.copyAndOpen).toHaveBeenCalledExactlyOnceWith(
      WAITING.userCode,
      WAITING.verificationUrl,
    );
    expect(logic.state.copyCodeState).toBe("success");
  });

  it("asks for a manual copy when the clipboard fails, then clears it", async () => {
    const service = createLoginService();
    service.copyAndOpen.mockRejectedValueOnce(new Error("Denied"));
    const { logic } = createAuthFormLogic({ [input]: service });
    await logic.initialize();
    await flush();

    await copy(logic);
    const message =
      "The code could not be copied automatically. Select and copy the code above before continuing.";
    expect(logic.state).toMatchObject({
      copyCodeState: "error",
      copyCodeError: message,
      error: message,
    });

    await copy(logic);
    expect(logic.state).toMatchObject({
      copyCodeState: "success",
      error: null,
    });
  });
});

describe("Claude authorization code", () => {
  async function openClaude(service = createLoginService()) {
    const form = createAuthFormLogic({ claudeLogin: service });
    await form.logic.initialize();
    await flush();
    form.logic.setClaudeAuthorizationCode("  code-1 ");
    return { ...form, service };
  }

  it("opens the provider page, and shows a blocked popup", async () => {
    const { logic, service } = await openClaude();
    logic.openClaudeLogin();
    expect(service.open).toHaveBeenCalledExactlyOnceWith(
      WAITING.verificationUrl,
    );

    service.open.mockImplementationOnce(() => {
      throw new Error("Popup blocked");
    });
    logic.openClaudeLogin();
    expect(logic.state.error).toBe("Popup blocked");
  });

  it("submits the trimmed code once", async () => {
    const { logic, service, history } = await openClaude();

    await Promise.all([
      logic.submitClaudeAuthorizationCode(),
      logic.submitClaudeAuthorizationCode(),
    ]);
    logic.setClaudeAuthorizationCode("code-2");
    await logic.submitClaudeAuthorizationCode();

    expect(service.submitCode).toHaveBeenCalledExactlyOnceWith("code-1");
    expect(history("submitCodeState")).toEqual([
      "pristine",
      "running",
      "success",
    ]);
    expect(logic.state.claudePairing).toEqual({
      ...WAITING,
      codeSubmitted: true,
    });
  });

  it("does not submit again when the provider reports a submitted code", async () => {
    const service = createLoginService();
    service.start.mockReturnValueOnce(
      Effect.succeed({ ...WAITING, codeSubmitted: true }),
    );
    const { logic } = await openClaude(service);

    await logic.submitClaudeAuthorizationCode();

    expect(service.submitCode).not.toHaveBeenCalled();
  });

  it("clears the code of the previous login after a restart", async () => {
    const { logic } = await openClaude();
    await logic.cleanup();

    await logic.initialize();
    await flush();

    expect(logic.state.claudeAuthorizationCode).toBe("");
  });

  it("keeps the code after a rejected submit, so the user can retry", async () => {
    const service = createLoginService();
    service.submitCode.mockReturnValueOnce(
      Effect.fail(new Error("Wrong code")),
    );
    const { logic } = await openClaude(service);

    await logic.submitClaudeAuthorizationCode();
    expect(logic.state).toMatchObject({
      claudeAuthorizationCode: "  code-1 ",
      submitCodeState: "error",
      submitCodeError: "Wrong code",
      error: "Wrong code",
    });

    await logic.submitClaudeAuthorizationCode();
    expect(logic.state.submitCodeState).toBe("success");
  });

  it("lets the user submit again after a defect", async () => {
    const service = createLoginService();
    service.submitCode.mockReturnValueOnce(Effect.die(new Error("Bug")));
    const { logic } = await openClaude(service);

    await logic.submitClaudeAuthorizationCode();
    expect(logic.state).toMatchObject({
      claudePairing: WAITING,
      isLoading: true,
      submitCodeState: "error",
      submitCodeError: "An unexpected error occurred",
      error: "Bug",
    });

    await logic.submitClaudeAuthorizationCode();
    expect(logic.state.submitCodeState).toBe("success");
  });

  it.each(["resolve", "reject"] as const)(
    "ignores the submit result after cancel (%s)",
    async (outcome) => {
      const service = createLoginService();
      const submit = deferred<PairingStatus>();
      service.submitCode.mockReturnValueOnce(
        Effect.tryPromise({
          try: () => submit.promise,
          catch: (error) => error,
        }),
      );
      const { logic } = await openClaude(service);
      const submitting = logic.submitClaudeAuthorizationCode();

      await logic.cancelClaudeLogin();
      if (outcome === "resolve") submit.resolve(WAITING);
      else submit.reject(new Error("Wrong code"));
      await submitting;

      expect(logic.state).toMatchObject({
        claudePairing: null,
        claudeAuthorizationCode: "",
        submitCodeState: "pristine",
        submitCodeError: null,
        error: null,
      });
    },
  );
});
