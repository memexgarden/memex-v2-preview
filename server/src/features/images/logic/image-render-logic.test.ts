import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { ImageRenderSourceService } from "../services/image-render-source-service";
import { ImageRenderLogic } from "./image-render-logic";

const png = () =>
  sharp({
    create: { width: 40, height: 20, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();

const payload = {
  sourceUrl: "https://storage.example/image.png",
  transform: { width: 10, format: "webp" },
};

function createLogic(
  fetch: (url: string, init: RequestInit) => Promise<Response>,
  limits: { maxSourceBytes?: number; sourceFetchTimeoutMs?: number } = {},
) {
  return new ImageRenderLogic({
    source: new ImageRenderSourceService({
      fetch: fetch as typeof globalThis.fetch,
    }),
    ...limits,
  });
}

const respond = async (init?: ResponseInit) => new Response(await png(), init);

/** Sends its headers and never its body, as a stuck storage does. */
const respondWithoutBody = async (_url: string, { signal }: RequestInit) =>
  new Response(
    new ReadableStream({
      start: (body) =>
        signal?.addEventListener("abort", () => body.error(signal.reason)),
    }),
  );

it("resizes the source and keeps its version", async () => {
  const logic = createLogic(() =>
    respond({ headers: { etag: '"source"', "last-modified": "Monday" } }),
  );

  const result = await logic.render(payload);

  if (result.kind !== "rendered") throw new Error("Expected an image");
  expect(await sharp(result.bytes).metadata()).toMatchObject({
    format: "webp",
    width: 10,
  });
  expect(result).toMatchObject({
    contentType: "image/webp",
    lastModified: "Monday",
  });
  expect(
    await logic.render({ ...payload, ifNoneMatch: result.etag }),
  ).toMatchObject({ kind: "not-modified", etag: result.etag });
});

it.each([
  [404, () => respond({ status: 404 }), 404, "SourceNotFound"],
  [500, () => respond({ status: 500 }), 502, "SourceFetchFailed"],
  [
    "a refused connection",
    () => Promise.reject(new Error("refused")),
    502,
    "SourceFetchFailed",
  ],
  [
    "bytes that are no image",
    async () => new Response("text"),
    422,
    "ImageProcessingError",
  ],
])("answers %s of the source", async (_name, fetch, httpStatus, code) => {
  await expect(createLogic(fetch).render(payload)).rejects.toMatchObject({
    name: "ImageRenderError",
    httpStatus,
    code,
  });
});

it("refuses a source that is too large", async () => {
  await expect(
    createLogic(() => respond(), { maxSourceBytes: 10 }).render(payload),
  ).rejects.toMatchObject({ httpStatus: 413, code: "SourceTooLarge" });
});

it("stops a source that sends no body in time", async () => {
  vi.useFakeTimers();
  try {
    const result = createLogic(respondWithoutBody, {
      sourceFetchTimeoutMs: 1_000,
    }).render(payload);
    const expected = expect(result).rejects.toMatchObject({
      httpStatus: 504,
      message: "Timed out reading source image",
    });
    await vi.advanceTimersByTimeAsync(1_000);
    await expected;
  } finally {
    vi.useRealTimers();
  }
});

it("stops the request of the source with its caller", async () => {
  const caller = new AbortController();
  let request: AbortSignal | null | undefined;
  const result = createLogic((url, init) => {
    request = init.signal;
    return respondWithoutBody(url, init);
  }).render(payload, { signal: caller.signal });
  const expected = expect(result).rejects.toMatchObject({
    httpStatus: 499,
    code: "RequestAborted",
  });

  await vi.waitFor(() => expect(request).toBeDefined());
  caller.abort();

  await expected;
  expect(request?.aborted).toBe(true);
});
