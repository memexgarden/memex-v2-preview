import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { expect, it, onTestFinished, vi } from "vitest";
import { createTestBackendServices } from "~/features/core/tests/test-services";
import { EmojiDataService } from "../services/emoji-data-service";
import { emojiDataProxy, emojiDataProxyOptions } from "./proxy";

/** The deployed handler, with a local HTTP server in the place of the CDN. */
async function setup(cdn: http.RequestListener) {
  vi.stubEnv("MEMEX_API_URL", "http://127.0.0.1:54321");
  vi.stubEnv("MEMEX_SERVICE_ROLE_KEY", "test-service-role-key");
  vi.stubEnv("MEMEX_STORAGE_KEY", "test-storage-key");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  const server = http.createServer(cdn);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  onTestFinished(() => {
    server.close();
    server.closeAllConnections();
  });
  const { port } = server.address() as AddressInfo;
  const services = {
    ...createTestBackendServices(),
    emojiData: new EmojiDataService({
      fetch: (input, init) =>
        fetch(
          `http://127.0.0.1:${port}${new URL(String(input)).pathname}`,
          init,
        ),
    }),
  };
  const { createFunctionHandler } = (await import(
    pathToFileURL(path.resolve(process.cwd(), "functions/_shared/wrapper.ts"))
      .href
  )) as {
    createFunctionHandler: (
      options: unknown,
      handler: unknown,
      overrides: { createServices: () => Promise<unknown> },
    ) => (request: Request) => Promise<Response>;
  };
  const handler = createFunctionHandler(emojiDataProxyOptions, emojiDataProxy, {
    createServices: async () => services,
  });
  return (signal?: AbortSignal) =>
    handler(
      new Request("http://127.0.0.1/emoji-data/en/data.json", { signal }),
    );
}

it("ends the CDN request when the reader leaves", async () => {
  const asked = Promise.withResolvers<void>();
  const onClose = vi.fn();
  const read = await setup((_request, response) => {
    response.once("close", () => onClose(response.writableFinished));
    asked.resolve();
  });
  const reader = new AbortController();

  const pending = read(reader.signal);
  await asked.promise;
  reader.abort();

  expect((await pending).status).toBe(499);
  // The time limit of the service would close the request after 15 seconds.
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith(false), 5_000);
});

it("streams a file that arrives after its headers", async () => {
  const file = await readFile(fileURLToPath(import.meta.url));
  const etag = `"${file.byteLength}"`;
  const rest = Promise.withResolvers<void>();
  onTestFinished(() => rest.resolve());
  const read = await setup((_request, response) => {
    response.writeHead(200, { "Content-Type": "application/json", ETag: etag });
    response.write(file.subarray(0, 100));
    void rest.promise.then(() => response.end(file.subarray(100)));
  });

  const response = await read(new AbortController().signal);
  rest.resolve();

  expect(response.status).toBe(200);
  expect(response.headers.get("etag")).toBe(etag);
  expect(Buffer.from(await response.arrayBuffer()).equals(file)).toBe(true);
});

it("answers with an error when the CDN sends no headers within the limit", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  onTestFinished(() => logged.mockRestore());
  const asked = Promise.withResolvers<void>();
  const onClose = vi.fn();
  const read = await setup((_request, response) => {
    response.once("close", () => onClose(response.writableFinished));
    asked.resolve();
  });

  const pending = read(new AbortController().signal);
  await asked.promise;
  await vi.advanceTimersByTimeAsync(15_000);

  const response = await pending;
  expect(response.status).toBe(500);
  expect(logged).toHaveBeenCalledWith(
    "Function error:",
    "This operation was aborted",
    expect.objectContaining({ name: "AbortError" }),
  );
  vi.useRealTimers();
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledWith(false), 5_000);
});
