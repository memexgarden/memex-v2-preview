import { Effect } from "effect";
import { expect, it, onTestFinished, vi } from "vitest";
import { ContentEnrichmentService } from "./content-enrichment-service";

const params = {
  sourceUrl: "https://media.test/cover.jpg",
  storagePath: "covers/page-1.webp",
  signedUploadUrl: "https://storage.test/upload",
  quality: 80,
  maxDimension: 1200,
};

function createService(fetchImpl: typeof fetch) {
  return new ContentEnrichmentService({
    fetch: fetchImpl,
    fetchRasterImage: () => Promise.reject(new Error("Not used")),
    imageOptimization: {
      publicOrigin: "https://memex.test",
      baseUrl: "https://images.test/transcribe",
      useLocalService: false,
      token: "image-token",
    },
  });
}

it("sends the image to the conversion route", async () => {
  const sent: Request[] = [];
  const service = createService(async (input, init) => {
    sent.push(new Request(input, init));
    return Response.json({});
  });

  await Effect.runPromise(service.optimizeRemoteImage(params));

  expect(sent[0]!.url).toBe("https://images.test/convert-remote-image-to-webp");
  expect(sent[0]!.headers.get("authorization")).toBe("Bearer image-token");
  expect(await sent[0]!.json()).toMatchObject({
    path: params.storagePath,
    maxWidth: params.maxDimension,
  });
});

it("reports the answer of a failed conversion", async () => {
  const service = createService(
    async () => new Response(" broken ", { status: 500 }),
  );
  await expect(
    Effect.runPromise(service.optimizeRemoteImage(params)),
  ).rejects.toThrow(
    "Railway image optimization failed with status 500: broken",
  );
});

it("ends after the time limit when the answer never comes, also as a write", async () => {
  vi.useFakeTimers();
  onTestFinished(() => void vi.useRealTimers());
  let signal: AbortSignal | null | undefined;
  // The answer has a head, but its body never ends.
  const service = createService(async (_input, init) => {
    signal = init?.signal;
    return new Response(new ReadableStream(), { status: 500 });
  });

  const result = expect(
    Effect.runPromise(
      Effect.uninterruptible(service.optimizeRemoteImage(params)),
    ),
  ).rejects.toThrow("Railway image optimization timed out after 45000ms");
  await vi.advanceTimersByTimeAsync(45_000);
  await result;

  expect(signal?.aborted).toBe(true);
});
