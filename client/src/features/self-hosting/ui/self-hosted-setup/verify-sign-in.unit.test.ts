import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { VerifySignInLogic, providerCheck } from "./verify-sign-in";

function createCheck({ accessToken = "token" as string | null } = {}) {
  const checks: PromiseWithResolvers<void>[] = [];
  const captureError = vi.fn();
  const logic = new VerifySignInLogic({
    accessToken,
    provider: "google",
    service: {
      verify: () =>
        Effect.tryPromise({
          try: () => {
            const check = Promise.withResolvers<void>();
            checks.push(check);
            return check.promise;
          },
          catch: (error) => error,
        }),
    },
    errorHandling: { captureError },
  });
  onTestFinished(() => logic.cleanup());
  return { logic, checks, captureError };
}

describe("VerifySignInLogic", () => {
  it("shows a verified sign-in", async () => {
    const { logic, checks, captureError } = createCheck();

    const started = logic.initialize();
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    expect(logic.state.verifyState).toBe("running");
    checks[0]?.resolve();
    await started;

    expect(logic.state).toEqual({ verifyState: "success", verifyError: null });
    expect(captureError).not.toHaveBeenCalled();
  });

  it("shows and reports a failed check once", async () => {
    const { logic, checks, captureError } = createCheck();

    const started = logic.initialize();
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    checks[0]?.reject(new Error("Different provider"));
    await started;

    expect(logic.state.verifyError).toBe("Different provider");
    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      new Error("Different provider"),
      { context: "self-hosted-setup-verify-sign-in", errorClass: "yellow" },
    );
  });

  it("reports a failed check once even when the page closed", async () => {
    const { logic, checks, captureError } = createCheck();
    const started = logic.initialize();
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    await logic.cleanup();
    const failure = new Error("Different provider");
    checks[0]?.reject(failure);
    await expect(started).rejects.toBeInstanceOf(InitializationCancelledError);
    await vi.waitFor(() =>
      expect(captureError).toHaveBeenCalledExactlyOnceWith(failure, {
        context: "self-hosted-setup-verify-sign-in",
        errorClass: "yellow",
      }),
    );
  });

  it("shows a sign-in without a token as incomplete, without a report", async () => {
    const { logic, checks, captureError } = createCheck({ accessToken: null });

    await logic.initialize();

    expect(logic.state.verifyError).toContain("Sign-up did not complete");
    expect(checks).toHaveLength(0);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("waits for the same check when the page shows again", async () => {
    const { logic, checks, captureError } = createCheck();

    void logic.initialize().catch(() => {});
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    void logic.cleanup();
    const reopened = logic.initialize();
    checks[0]?.resolve();
    await reopened;

    expect(checks).toHaveLength(1);
    expect(captureError).not.toHaveBeenCalled();
    expect(logic.state).toEqual({ verifyState: "success", verifyError: null });
  });
});

describe("providerCheck", () => {
  /** Answers the user read, then the logout. */
  function stubAuth(provider: string, logout: () => Promise<Response>) {
    const request = vi.fn((url: string, _options: RequestInit) =>
      url.includes("/logout")
        ? logout()
        : Promise.resolve(Response.json({ app_metadata: { provider } })),
    );
    vi.stubGlobal("fetch", request);
    onTestFinished(() => void vi.unstubAllGlobals());
    return request;
  }
  const verify = () =>
    Effect.runPromise(providerCheck.verify("google", "token"));

  it("names the wrong provider also when the logout fails", async () => {
    stubAuth("github", async () => new Response(null, { status: 500 }));

    await expect(verify()).rejects.toMatchObject({
      message: "The sign-in completed with a different provider.",
      cause: { message: "The verification session could not be closed." },
    });
  });

  it("fails when the session of the right provider stays open", async () => {
    stubAuth("google", async () => new Response(null, { status: 500 }));

    await expect(verify()).rejects.toThrow(
      "The verification session could not be closed.",
    );
  });

  it("closes the session when the page closes during the check", async () => {
    const request = stubAuth(
      "google",
      async () => new Response(null, { status: 204 }),
    );
    const user = Promise.withResolvers<Response>();
    request.mockReturnValueOnce(user.promise);
    const logic = new VerifySignInLogic({
      accessToken: "token",
      provider: "google",
      service: providerCheck,
      errorHandling: { captureError: vi.fn() },
    });
    void logic.initialize().catch(() => {});
    await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());

    await logic.cleanup();
    user.resolve(Response.json({ app_metadata: { provider: "google" } }));

    await vi.waitFor(() =>
      expect(request).toHaveBeenLastCalledWith(
        expect.stringContaining("/logout"),
        expect.anything(),
      ),
    );
    expect(request.mock.lastCall?.[1].signal?.aborted).toBe(false);
  });
});
