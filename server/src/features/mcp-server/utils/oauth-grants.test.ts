import { expect, test, vi } from "vitest";
import { InstanceAuthError } from "../../auth/types";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { runBoundaryEffect } from "../../core/utils/boundary-effect";
import { handleAuthorizationComplete } from "./oauth-grants";

/** Approves a connector while the sign-in service gives this answer. */
function approve(getUserForAccessToken: () => Promise<unknown>) {
  const logError = vi.fn();
  const deps = {
    services: {
      authAdmin: { getUserForAccessToken },
      logger: { error: logError },
    },
  } as unknown as FunctionHandlerDeps;
  const request = new Request(
    "https://memex.test/api/oauth/authorize/complete",
    { method: "POST", headers: { authorization: "Bearer session" } },
  );
  return {
    logError,
    answer: runBoundaryEffect(handleAuthorizationComplete(request, deps)),
  };
}

test("refuses a session that the sign-in service refuses", async () => {
  const { answer } = approve(async () => ({
    user: null,
    error: new InstanceAuthError("Session expired", 401),
  }));
  const response = await answer;
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ error: "access_denied" });
});

test.each([undefined, 429, 500, 503])(
  "reports an outage when the session check fails with %s",
  async (status) => {
    const failure = new InstanceAuthError("No answer", status);
    const { answer, logError } = approve(async () => ({
      user: null,
      error: failure,
    }));
    await expect(answer).rejects.toMatchObject({
      httpStatus: 503,
      cause: failure,
    });
    expect(logError).toHaveBeenCalledOnce();
  },
);

test("reports an outage when the session check does not finish", async () => {
  const failure = new Error("Connection reset");
  const { answer } = approve(() => Promise.reject(failure));
  await expect(answer).rejects.toMatchObject({
    httpStatus: 503,
    cause: failure,
  });
});
