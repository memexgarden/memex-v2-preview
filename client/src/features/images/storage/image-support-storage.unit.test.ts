import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { ImageSupportStorage } from "./image-support-storage";

const image = {
  signedUploadUrl: "https://memex.garden/upload",
  bytes: new Uint8Array([1, 2, 3]),
  mimeType: "image/png",
};

class FakeRequest {
  upload: Pick<XMLHttpRequestUpload, "onprogress"> = { onprogress: null };
  onload?: () => void;
  onabort?: () => void;
  status = 200;
  responseText = "";
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort?.());
}

function setup(options: { fetch?: typeof fetch; request?: FakeRequest }) {
  return new ImageSupportStorage({
    logger: new MemoryLoggerService(),
    getIndexedDBFactory: () => undefined,
    fetch: options.fetch ?? vi.fn(),
    createUploadRequest: options.request
      ? () => options.request as unknown as XMLHttpRequest
      : undefined,
  });
}

it("aborts the upload request of a stopped caller", async () => {
  const request = new FakeRequest();
  const owner = new AbortController();
  const stopped = expect(
    Effect.runPromise(setup({ request }).upload(image), {
      signal: owner.signal,
    }),
  ).rejects.toThrow();
  await vi.waitFor(() => expect(request.send).toHaveBeenCalledOnce());
  owner.abort();
  await stopped;
  expect(request.abort).toHaveBeenCalledOnce();
});

it("aborts the upload of a background without XMLHttpRequest", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise(() => {}));
  const owner = new AbortController();
  const stopped = expect(
    Effect.runPromise(setup({ fetch }).upload(image), { signal: owner.signal }),
  ).rejects.toThrow();
  await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  owner.abort();
  await stopped;
  expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
});

it("reports the end of an upload, and a refused or empty one as failed", async () => {
  const onProgress = vi.fn();
  const request = new FakeRequest();
  request.send.mockImplementation(() => request.onload?.());
  const storage = setup({ request });

  await Effect.runPromise(storage.upload({ ...image, onProgress }));
  expect(onProgress).toHaveBeenLastCalledWith(1);

  request.status = 500;
  await expect(Effect.runPromise(storage.upload(image))).rejects.toThrow(
    "Failed to upload image: 500",
  );
  await expect(
    Effect.runPromise(storage.upload({ ...image, bytes: new Uint8Array() })),
  ).rejects.toThrow("Image bytes are empty");
});
