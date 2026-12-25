import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Effect } from "effect";
import { afterEach, expect, it, vi } from "vitest";
import { text } from "node:stream/consumers";
import { assertOpenRouterKey } from "./openrouter-key-service";

const closers: (() => void)[] = [];

afterEach(() => {
  for (const close of closers.splice(0)) close();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("tells the admin to try again, and reports the status of OpenRouter", async () => {
  const report = Promise.withResolvers<string>();
  const server = createServer((request, response) => {
    if (request.url === "/api/v1/key") {
      response.writeHead(500).end();
      return;
    }
    void text(request).then(report.resolve);
    response.end("{}");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  closers.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const openRouterOrigin = "https://openrouter.ai";
  const { fetch } = globalThis;
  vi.stubGlobal("fetch", (url: string, init?: RequestInit) =>
    fetch(url.replace(openRouterOrigin, `http://127.0.0.1:${port}`), init),
  );
  vi.stubEnv("SENTRY_DSN", `http://public@127.0.0.1:${port}/1`);
  vi.stubEnv("MEMEX_DISABLE_SENTRY", "");
  vi.stubEnv("NODE_ENV", "staging");

  const failure = await Effect.runPromise(
    Effect.flip(assertOpenRouterKey("sk-or-v1-test")),
  );
  expect(failure).toMatchObject({
    message: "OpenRouter could not check this key. Try again.",
    statusCode: 502,
  });
  const event = JSON.parse((await report.promise).trim().split("\n").at(-1)!);
  expect(event).toMatchObject({
    tags: { context: "self-hosting:openrouter-key-check" },
    extra: { status: 500 },
  });
});
