import { afterEach, expect, it, vi } from "vitest";
import {
  AuthServiceUnavailableError,
  authenticateRuntimeRequest,
} from "./request-auth";
import { runRuntimeEffect } from "./runtime-scope";

const authenticate = (status: number, body: object = {}) => {
  vi.stubGlobal("fetch", async () => Response.json(body, { status }));
  return runRuntimeEffect(
    authenticateRuntimeRequest({
      bearerToken: "user-token",
      serviceToken: "",
      serviceUserId: "",
      expectedServiceToken: "service-token",
      authOrigin: "http://auth.test",
      publishableKey: "publishable",
    }),
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
});

it.each([408, 429, 500, 503])(
  "does not call a token invalid when the login service answers %i",
  async (status) => {
    await expect(authenticate(status)).rejects.toThrow(
      new AuthServiceUnavailableError(
        `Authentication service failed (${status})`,
      ),
    );
  },
);

it("accepts or refuses a token that the login service checked", async () => {
  expect(await authenticate(200, { id: "user-1" })).toEqual({
    userId: "user-1",
    isServiceAuthenticated: false,
  });
  await expect(authenticate(401)).rejects.toThrow("Invalid bearer token");
});
