import path from "node:path";
import { pathToFileURL } from "node:url";
import { Effect, Fiber } from "effect";
import { expect, it } from "vitest";
import { SafeOutboundRequestService } from "./safe-outbound-request-service";

const SHORT_URL = "https://short.example/a";

/** The resolver of the function, with the real outbound Service. */
async function createResolver(send: typeof globalThis.fetch) {
  const { ShortUrlResolverLogic } = await import(
    pathToFileURL(
      path.resolve(process.cwd(), "functions/resolve-short-url/logic.ts"),
    ).href
  );
  const outbound = new SafeOutboundRequestService(send, async () => [
    "93.184.216.34",
  ]);
  return (url: string): Effect.Effect<unknown, unknown> =>
    new ShortUrlResolverLogic(outbound).execute({ url });
}

it("asks with GET when the site refuses HEAD, and does not read the page", async () => {
  const methods: Array<string | undefined> = [];
  let bodyCancelled = false;
  const resolve = await createResolver(async (_url, init) => {
    methods.push(init?.method);
    if (init?.method === "HEAD") throw new TypeError("refused");
    return new Response(
      new ReadableStream({
        cancel() {
          bodyCancelled = true;
        },
      }),
    );
  });

  await expect(Effect.runPromise(resolve(SHORT_URL))).resolves.toEqual({
    inputUrl: SHORT_URL,
    resolvedUrl: SHORT_URL,
    status: 200,
  });
  expect(methods).toEqual(["HEAD", "GET"]);
  expect(bodyCancelled).toBe(true);
});

it("fails for a missing URL and for a site that does not answer", async () => {
  const resolve = await createResolver(async () => {
    throw new TypeError("refused");
  });

  await expect(Effect.runPromise(resolve(" "))).rejects.toThrow(
    'Missing "url" field',
  );
  await expect(Effect.runPromise(resolve(SHORT_URL))).rejects.toThrow(
    "Failed to resolve URL: refused",
  );
});

it("stops the request and sends no second one when the caller leaves", async () => {
  const asked = Promise.withResolvers<AbortSignal | null | undefined>();
  const methods: Array<string | undefined> = [];
  const resolve = await createResolver((_url, init) => {
    methods.push(init?.method);
    asked.resolve(init?.signal);
    return new Promise(() => {});
  });

  const running = Effect.runFork(resolve(SHORT_URL));
  const signal = await asked.promise;
  await Effect.runPromise(Fiber.interrupt(running));

  expect(signal?.aborted).toBe(true);
  expect(methods).toEqual(["HEAD"]);
});
