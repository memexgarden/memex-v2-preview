import { Effect, Fiber } from "effect";
import { once } from "node:events";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { readProviderAccount } from "./read-provider-account";

it("stops the request when it is interrupted while it reads the body", async () => {
  const server = createServer((_request, response) => {
    // The headers arrive, but the body never ends.
    response.writeHead(200, { "Content-Type": "application/json" });
    response.write('{"account":');
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const requested = once(server, "request");
  const reading = Effect.runFork(
    readProviderAccount({
      url: `http://127.0.0.1:${port}`,
      refused: "Refused",
    }),
  );
  const [, response] = (await requested) as [unknown, ServerResponse];
  const stopped = once(response, "close");
  // Lets the client receive the headers and start to read the body.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const started = Date.now();

  await Effect.runPromise(Fiber.interrupt(reading));
  await stopped;

  expect(Date.now() - started).toBeLessThan(2_000);
  server.close();
});
