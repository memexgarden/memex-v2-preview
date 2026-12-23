import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { Cause, Effect, Exit } from "effect";
import { afterEach, describe, expect, it } from "vitest";
import {
  nodePinnedOutboundTransport,
  nodePinnedOutboundTransportEffect,
} from "./safe-outbound-node-transport";

const openServers: Server[] = [];

async function startServer(
  handler: RequestListener,
): Promise<{ port: number; server: Server }> {
  const server = createServer(handler);
  openServers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { port: (server.address() as AddressInfo).port, server };
}

afterEach(async () => {
  while (openServers.length > 0) {
    const server = openServers.pop()!;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe("nodePinnedOutboundTransportEffect", () => {
  it("stays lazy until executed and decodes gzip responses", async () => {
    let hits = 0;
    const payload = "Memex pinned transport gzip payload";
    const { port } = await startServer((_req, res) => {
      hits += 1;
      res.writeHead(200, {
        "content-type": "text/plain",
        "content-encoding": "gzip",
      });
      res.end(gzipSync(Buffer.from(payload)));
    });

    const controller = new AbortController();
    const effect = nodePinnedOutboundTransportEffect(
      new URL(`http://example.test:${port}/data`),
      { method: "GET", signal: controller.signal },
      ["127.0.0.1"],
    );
    expect(hits).toBe(0);

    const response = await Effect.runPromise(effect);
    expect(hits).toBe(1);
    expect(await response.text()).toBe(payload);
  });

  it("destroys the socket when interrupted before response headers arrive", async () => {
    const requestArrived = Promise.withResolvers<void>();
    const socketClosed = Promise.withResolvers<void>();

    const { port } = await startServer((req, _res) => {
      req.socket.once("close", () => socketClosed.resolve());
      requestArrived.resolve();
    });

    const fiberAbort = new AbortController();
    const pending = Effect.runPromiseExit(
      nodePinnedOutboundTransportEffect(
        new URL(`http://example.test:${port}/slow-headers`),
        { method: "GET" },
        ["127.0.0.1"],
      ),
      { signal: fiberAbort.signal },
    );

    await requestArrived.promise;
    fiberAbort.abort();

    const exit = await pending;
    expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
      true,
    );
    await socketClosed.promise;
  });

  it("aborts a streaming gzip body with the caller signal reason and closes the upstream socket", async () => {
    const firstChunkSent = Promise.withResolvers<void>();
    const socketClosed = Promise.withResolvers<void>();

    const { port } = await startServer((req, res) => {
      req.socket.once("close", () => socketClosed.resolve());
      res.writeHead(200, {
        "content-type": "text/plain",
        "content-encoding": "gzip",
      });
      // Write a valid partial gzip header so headers flush while the body stays open.
      res.write(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00]));
      firstChunkSent.resolve();
    });

    const controller = new AbortController();
    const response = await nodePinnedOutboundTransport(
      new URL(`http://example.test:${port}/stream`),
      { method: "GET", signal: controller.signal },
      ["127.0.0.1"],
    );

    await firstChunkSent.promise;
    const timeoutError = new DOMException(
      "Outbound request timed out after 50ms",
      "TimeoutError",
    );
    const readPromise = response.text();
    controller.abort(timeoutError);

    await expect(readPromise).rejects.toMatchObject({
      name: "TimeoutError",
      message: "Outbound request timed out after 50ms",
    });
    await socketClosed.promise;
  });

  it("closes the upstream socket when the consumer cancels the response body", async () => {
    const socketClosed = Promise.withResolvers<void>();
    const { port } = await startServer((req, res) => {
      req.socket.once("close", () => socketClosed.resolve());
      res.writeHead(200, { "content-type": "application/octet-stream" });
      res.write(Buffer.from("first-chunk"));
    });

    const response = await Effect.runPromise(
      nodePinnedOutboundTransportEffect(
        new URL(`http://example.test:${port}/cancel-body`),
        { method: "GET" },
        ["127.0.0.1"],
      ),
    );

    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toBe("first-chunk");

    await reader.cancel("consumer stopped");
    await socketClosed.promise;
  });
});
