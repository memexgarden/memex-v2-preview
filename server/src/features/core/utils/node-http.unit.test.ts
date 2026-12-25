import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, expect, it } from "vitest";
import { runBoundaryEffect } from "./boundary-effect";
import { readRequestBody, toWebRequest, writeWebResponse } from "./node-http";

const servers: http.Server[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

async function serve(handler: http.RequestListener): Promise<number> {
  const server = http.createServer(handler);
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

it("stops the source of an answer that a HEAD request does not read", async () => {
  let sourceCancelled = false;
  const written = Promise.withResolvers<void>();
  const port = await serve((_request, response) => {
    writeWebResponse({
      requestMethod: "HEAD",
      source: new Response(
        new ReadableStream({
          cancel() {
            sourceCancelled = true;
          },
        }),
        { status: 206, headers: { "X-Answer": "head" } },
      ),
      target: response,
    }).then(written.resolve, written.reject);
  });

  const answer = await fetch(`http://127.0.0.1:${port}/`, { method: "HEAD" });
  await written.promise;

  expect(answer.status).toBe(206);
  expect(answer.headers.get("x-answer")).toBe("head");
  expect(sourceCancelled).toBe(true);
});

it("sends the headers of an event stream before its first event", async () => {
  const port = await serve((_request, response) => {
    void writeWebResponse({
      requestMethod: "GET",
      source: new Response(new ReadableStream(), {
        headers: { "Content-Type": "text/event-stream; charset=utf-8" },
      }),
      target: response,
    });
  });
  const client = new AbortController();

  const answer = await fetch(`http://127.0.0.1:${port}/`, {
    signal: client.signal,
  });

  expect(answer.status).toBe(200);
  expect(answer.headers.get("content-type")).toContain("text/event-stream");
  client.abort();
});

it("sends a large answer in order to a slow reader", async () => {
  const parts = Array.from({ length: 64 }, (_, index) =>
    Buffer.alloc(64 * 1024, index),
  );
  const written = Promise.withResolvers<void>();
  const port = await serve((_request, response) => {
    const pending = [...parts];
    writeWebResponse({
      requestMethod: "GET",
      source: new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            const part = pending.shift();
            if (part) controller.enqueue(part);
            else controller.close();
          },
        }),
      ),
      target: response,
    }).then(written.resolve, written.reject);
  });

  const received = await new Promise<Buffer>((resolve, reject) => {
    http
      .get({ port, host: "127.0.0.1" }, async (response) => {
        await new Promise((next) => setTimeout(next, 50));
        const chunks: Buffer[] = [];
        for await (const chunk of response) chunks.push(chunk as Buffer);
        resolve(Buffer.concat(chunks));
      })
      .on("error", reject);
  });
  await written.promise;

  expect(received.equals(Buffer.concat(parts))).toBe(true);
});

it("stops the source when the client leaves before it reads the answer", async () => {
  const sourceCancelled = Promise.withResolvers<void>();
  const written = Promise.withResolvers<void>();
  const port = await serve((_request, response) => {
    writeWebResponse({
      requestMethod: "GET",
      source: new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            controller.enqueue(new Uint8Array(1024 * 1024));
          },
          cancel() {
            sourceCancelled.resolve();
          },
        }),
      ),
      target: response,
    }).then(written.resolve, written.reject);
  });

  const request = http.get({ port, host: "127.0.0.1" }, (response) => {
    response.on("error", () => undefined);
    setTimeout(() => request.destroy(), 50);
  });
  request.on("error", () => undefined);

  await sourceCancelled.promise;
  await written.promise;
});

it("reports a source that fails while the client still reads", async () => {
  const failure = new Error("source failed");
  const written = Promise.withResolvers<unknown>();
  const port = await serve((_request, response) => {
    writeWebResponse({
      requestMethod: "GET",
      source: new Response(
        new ReadableStream<Uint8Array>({
          start: (controller) => controller.enqueue(new Uint8Array(1)),
          pull: (controller) => controller.error(failure),
        }),
      ),
      target: response,
    }).then(
      () => written.resolve(undefined),
      (error: unknown) => {
        written.resolve(error);
        response.destroy();
      },
    );
  });

  await fetch(`http://127.0.0.1:${port}/`).then(
    (answer) => answer.arrayBuffer().catch(() => undefined),
    () => undefined,
  );

  expect(await written.promise).toBe(failure);
});

it("keeps the method, repeated headers and bytes of a request", async () => {
  const converted = Promise.withResolvers<Request>();
  const port = await serve((request, response) => {
    toWebRequest({
      request,
      url: new URL("http://core.test/path?q=1"),
      maxBodyBytes: 8,
    })
      .then(converted.resolve, converted.reject)
      .finally(() => response.end());
  });

  const request = http.request({
    port,
    host: "127.0.0.1",
    method: "PUT",
    headers: { "X-Part": ["a", "b"] },
  });
  request.write("1234");
  request.end("5678");
  const result = await converted.promise;

  expect(result.method).toBe("PUT");
  expect(result.url).toBe("http://core.test/path?q=1");
  expect(result.headers.get("x-part")).toBe("a, b");
  expect(await result.text()).toBe("12345678");
});

it("refuses a body without a stated length when it passes the limit", async () => {
  const failure = Promise.withResolvers<unknown>();
  const port = await serve((request) => {
    toWebRequest({
      request,
      url: new URL("http://core.test/"),
      maxBodyBytes: 4,
    }).then(failure.resolve, failure.resolve);
  });

  const request = http.request({ port, host: "127.0.0.1", method: "POST" });
  request.on("error", () => undefined);
  request.write("1234");
  request.write("5");

  expect(await failure.promise).toMatchObject({
    message: "Request body exceeds the 4-byte limit",
  });
});

it("lets go of a stalled upload when its reader stops", async () => {
  const stopped = new AbortController();
  const uploadClosed = Promise.withResolvers<void>();
  const result = Promise.withResolvers<unknown>();
  const port = await serve((request) => {
    request.once("close", uploadClosed.resolve);
    runBoundaryEffect(
      readRequestBody({
        request,
        maxBytes: 64,
        tooLarge: () => new Error("too large"),
      }),
      { signal: stopped.signal },
    ).then(result.resolve, result.resolve);
    // The reader has the only chunk by then and waits for the next one.
    setTimeout(() => stopped.abort(), 50);
  });

  const request = http.request({ port, host: "127.0.0.1", method: "POST" });
  request.on("error", () => undefined);
  request.write("1234");

  expect(await result.promise).toMatchObject({ name: "RequestCancelledError" });
  await uploadClosed.promise;
});
