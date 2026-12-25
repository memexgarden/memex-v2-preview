import { generateKeyPairSync } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { MEMEX_V1_FIREBASE_PROJECT_ID } from "./contracts";
import { createServiceAccountAccessToken } from "./source";

afterEach(() => vi.restoreAllMocks());

it("ends a token request that takes too long", async () => {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const requestToken = () =>
    createServiceAccountAccessToken(
      {
        projectId: MEMEX_V1_FIREBASE_PROJECT_ID,
        clientEmail: "reader@example.com",
        privateKey: privateKey
          .export({ format: "pem", type: "pkcs8" })
          .toString(),
      },
      async (_url, init) => {
        init?.signal?.throwIfAborted();
        return Response.json({ access_token: "token" });
      },
    );
  await expect(requestToken()).resolves.toBe("token");

  const limit = vi
    .spyOn(AbortSignal, "timeout")
    .mockImplementation(() => AbortSignal.abort(new Error("Too slow")));
  await expect(requestToken()).rejects.toThrow("Too slow");
  expect(limit).toHaveBeenCalledWith(30_000);
});
