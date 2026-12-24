import {
  createServer,
  type RequestListener,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it, onTestFinished } from "vitest";
import type { SelfHostedServerConfig } from "./config";
import { createExtensionPairingRuntime } from "./pairing-runtime";

const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
const INSTANCE_ID = "5f0c2c1e-7a53-4c59-9d39-0d4f1b0f2a11";

async function startServer(handler: RequestListener): Promise<string> {
  const server = createServer(handler);
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Asks the real pairing route for a code while Memex Auth gives this answer. */
async function requestCode(answerAuth: (response: ServerResponse) => void) {
  const authOrigin = await startServer((_request, response) =>
    answerAuth(response),
  );
  const runtime = createExtensionPairingRuntime({
    allowedCorsOrigins: [],
    allowedExtensionOrigins: [],
    allowedExtensionIds: [EXTENSION_ID],
    pairingTtlMs: 60_000,
    upstreams: { auth: authOrigin },
    discovery: { instanceId: INSTANCE_ID, publishableKey: "pub-key" },
  } as unknown as SelfHostedServerConfig);
  const origin = await startServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    void runtime.handle({ request, response, url });
  });
  return fetch(`${origin}/api/auth/extension-pairing/code`, {
    method: "POST",
    headers: { Authorization: "Bearer valid-access-token-1" },
    body: JSON.stringify({
      instanceId: INSTANCE_ID,
      extensionId: EXTENSION_ID,
      nonce: "n".repeat(43),
      session: {
        accessToken: "valid-access-token-1",
        refreshToken: "refresh-token",
        expiresAt: null,
      },
    }),
  });
}

it("does not call the session invalid when Memex Auth is unavailable", async () => {
  const response = await requestCode((auth) => auth.writeHead(503).end());
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({
    error: "extension_pairing_failed",
    message: "Memex could not check your session. Try again in a moment.",
  });
});

it("refuses a session that Memex Auth refuses", async () => {
  const response = await requestCode((auth) => auth.writeHead(401).end());
  expect(response.status).toBe(401);
});

it("gives a code to a valid session", async () => {
  const response = await requestCode((auth) => {
    auth.writeHead(200, { "content-type": "application/json" });
    auth.end(JSON.stringify({ id: "user-1" }));
  });
  expect(response.status).toBe(201);
});
