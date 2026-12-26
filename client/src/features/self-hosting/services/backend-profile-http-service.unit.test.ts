import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect, Fiber } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { BackendProfileHttpService } from "./backend-profile-http-service";

const instanceId = "11111111-1111-4111-8111-111111111111";
const service = new BackendProfileHttpService();

/** A server that sends the headers and the start of an answer that never ends. */
async function startUnfinishedServer() {
  const started = Promise.withResolvers<ServerResponse>();
  const server = createServer((_request, response) => {
    response.writeHead(200, { "content-type": "application/json" });
    response.write("{", () => started.resolve(response));
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  return { origin: `http://127.0.0.1:${port}`, started: started.promise };
}

it.each<[string, (publicOrigin: string) => Effect.Effect<unknown, unknown>]>([
  [
    "compatibility check",
    (publicOrigin) =>
      service.getCompatibility({
        publicOrigin,
        instanceId,
        extensionVersion: "3.4.5",
      }),
  ],
  [
    "pairing exchange",
    (publicOrigin) =>
      service.exchangePairingCode({
        publicOrigin,
        instanceId,
        nonce: "a".repeat(64),
        code: "c".repeat(40),
      }),
  ],
])(
  "closes the connection of an interrupted %s while the answer arrives",
  async (_name, request) => {
    const { origin, started } = await startUnfinishedServer();
    const fiber = Effect.runFork(request(origin));
    const response = await started;
    // The server cannot see when the client has read the headers.
    await new Promise((resolve) => setTimeout(resolve, 50));
    const closed = once(response, "close");
    await Effect.runPromise(Fiber.interrupt(fiber));
    await closed;
    expect(response.writableFinished).toBe(false);
  },
  2_000,
);

it("names the server when its pairing answer has no session", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ accessToken: null })),
  );
  onTestFinished(() => void vi.unstubAllGlobals());
  const error = await Effect.runPromise(
    Effect.flip(
      service.exchangePairingCode({
        publicOrigin: "https://team.example",
        instanceId,
        nonce: "a".repeat(64),
        code: "c".repeat(40),
      }),
    ),
  );
  expect(error).toMatchObject({
    message:
      "The Memex server sent an invalid answer to the sign-in. Try again.",
  });
});
