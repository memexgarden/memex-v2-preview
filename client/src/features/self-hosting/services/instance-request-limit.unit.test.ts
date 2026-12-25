import { Effect } from "effect";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { runCacheRead } from "@/features/core/utils/cache-read";
import { AdminUpdateService } from "./admin-update-service";
import { ExtensionPairingService } from "./extension-pairing-service";

const LATE = /^The server did not answer in time\./;

/** A server whose answer never ends. It counts the requests that it gets. */
async function startSlowServer(sendStart: (response: ServerResponse) => void) {
  const requests: string[] = [];
  const received = Promise.withResolvers<ServerResponse>();
  const server = createServer((request, response) => {
    requests.push(`${request.method} ${request.url}`);
    sendStart(response);
    received.resolve(response);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return {
    publicOrigin: `http://127.0.0.1:${port}`,
    requests,
    received: received.promise,
  };
}

const admin = new AdminUpdateService();
const pairing = new ExtensionPairingService({ fetch });
const accessToken = "token-1";
/** Each write with the status whose body it reads. */
const writes: [
  string,
  number,
  (publicOrigin: string) => Effect.Effect<unknown, unknown>,
][] = [
  [
    "PUT /api/admin/features",
    200,
    (publicOrigin) =>
      admin.saveFeature({ publicOrigin, accessToken, payload: {} as never }),
  ],
  [
    "POST /api/setup/admin",
    500,
    (publicOrigin) =>
      admin.createSetupAdmin({ publicOrigin, email: "a@b.test", password: "" }),
  ],
  [
    "POST /api/auth/extension-pairing/code",
    201,
    (publicOrigin) =>
      pairing.createCode({
        publicOrigin,
        extensionId: "extension",
        instanceId: "11111111-1111-4111-8111-111111111111",
        nonce: "a".repeat(64),
        session: { accessToken } as never,
      }),
  ],
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
});

it.each(
  writes.flatMap(([request, status, send]) => [
    { request, send, answer: "has no answer", sendStart: () => undefined },
    {
      request,
      send,
      answer: "has an answer without an end",
      sendStart: (response: ServerResponse) => {
        response.writeHead(status, { "content-type": "application/json" });
        response.write("{");
      },
    },
  ]),
)(
  "ends $request that $answer, and sends it one time",
  async ({ request, send, sendStart }) => {
    const server = await startSlowServer(sendStart);
    const outcome = runBoundaryEffect(send(server.publicOrigin)).then(
      () => "answered",
      (error: Error) => error.message,
    );
    const response = await server.received;
    const closed = once(response, "close");
    // The server cannot see when the client has read the headers.
    await new Promise((resolve) => setImmediate(resolve));
    // The limits of the server itself end first.
    await vi.advanceTimersByTimeAsync(45_000);
    expect(response.destroyed).toBe(false);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(await outcome).toMatch(LATE);
    await closed;
    expect(server.requests).toEqual([request]);
  },
);

it("keeps the reason of a caller that stops first", async () => {
  const server = await startSlowServer(() => undefined);
  const caller = new AbortController();
  const read = runCacheRead(
    admin.setupState(server.publicOrigin),
    caller.signal,
  );
  const response = await server.received;
  const closed = once(response, "close");
  const reason = new Error("The page closed");
  caller.abort(reason);
  await expect(read).rejects.toBe(reason);
  await closed;
  expect(vi.getTimerCount()).toBe(0);
});
