import { describe, expect, it, onTestFinished, vi } from "vitest";
import { VerifySignInLogic } from "./verify-sign-in";

function createCheck({ accessToken = "token" as string | null } = {}) {
  const checks: PromiseWithResolvers<void>[] = [];
  const captureError = vi.fn();
  const logic = new VerifySignInLogic({
    accessToken,
    provider: "google",
    service: {
      verify: () => {
        const check = Promise.withResolvers<void>();
        checks.push(check);
        return check.promise;
      },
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

  it("shows a sign-in without a token as incomplete, without a report", async () => {
    const { logic, checks, captureError } = createCheck({ accessToken: null });

    await logic.initialize();

    expect(logic.state.verifyError).toContain("Sign-up did not complete");
    expect(checks).toHaveLength(0);
    expect(captureError).not.toHaveBeenCalled();
  });

  it("ignores the stopped check when the page shows again", async () => {
    const { logic, checks, captureError } = createCheck();

    void logic.initialize().catch(() => {});
    await vi.waitFor(() => expect(checks).toHaveLength(1));
    void logic.cleanup();
    const reopened = logic.initialize();
    checks[0]?.reject(new Error("The request was aborted"));
    await vi.waitFor(() => expect(checks).toHaveLength(2));
    checks[1]?.resolve();
    await reopened;

    expect(captureError).not.toHaveBeenCalled();
    expect(logic.state).toEqual({ verifyState: "success", verifyError: null });
  });
});
