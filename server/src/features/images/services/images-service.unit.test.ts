import { Cause, Effect, Exit } from "effect";
import { expect, it } from "vitest";
import { SafeOutboundRequestService } from "../../core/services/safe-outbound-request-service";
import { ImagesService } from "./images-service";

function createService(response: Response) {
  const requests: (AbortSignal | null | undefined)[] = [];
  const service = new ImagesService({
    fetch,
    outbound: new SafeOutboundRequestService(
      async (_url, init) => {
        requests.push(init?.signal);
        return response;
      },
      async () => ["93.184.216.34"],
    ),
  });
  return { service, requests };
}

it.each([
  {
    body: "fails",
    pull: (controller: ReadableStreamDefaultController) =>
      controller.error(new Error("Connection lost")),
  },
  { body: "stalls", pull: () => new Promise<void>(() => {}) },
])(
  "reports the HTTP status when the error body $body",
  { timeout: 2_000 },
  async ({ pull }) => {
    const { service } = createService(
      new Response(new ReadableStream({ pull }), { status: 503 }),
    );

    await expect(
      Effect.runPromise(
        service.fetchRemoteImageForAnalysis("https://example.com/image"),
      ),
    ).rejects.toThrow("Failed to fetch remote asset for analysis (status 503)");
  },
);

it("stops the body read when the caller stops", async () => {
  const reading = Promise.withResolvers<void>();
  const { service, requests } = createService(
    new Response(
      new ReadableStream(
        {
          pull: () => {
            reading.resolve();
            return new Promise<void>(() => {});
          },
        },
        { highWaterMark: 0 },
      ),
    ),
  );
  const caller = new AbortController();
  const pending = Effect.runPromiseExit(
    service.fetchRemoteImageForAnalysis("https://example.com/image"),
    { signal: caller.signal },
  );

  await reading.promise;
  caller.abort();

  const exit = await pending;
  expect(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)).toBe(
    true,
  );
  expect(requests.map((signal) => signal?.aborted)).toEqual([true]);
});
