import { afterEach, describe, expect, it, vi } from "vitest";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import { createTestImageSupportBackground } from "./test-image-support-background";
import type { ImageSupportEvent } from "./types";

const image = {
  id: "image-1",
  bytes: "aW1hZ2U=",
  mimeType: "image/png",
  isReference: true,
  skipContentEntitySave: true,
  recoverable: true,
} as const;

/** The real image Logic and the real outbox in its own browser page. */
function setup(answer?: () => Promise<unknown>) {
  const outbox = createOutbox();
  const background = createTestImageSupportBackground({
    answer,
    saveOutbox: outbox.storage,
  });
  const events: ImageSupportEvent[] = [];
  background.logic.events.listen((event) => void events.push(event));
  const failures = () =>
    background.captureError.mock.calls
      .filter(([, options]) => !options.context.includes("local-compression"))
      .map(([error, options]) => ({ error, ...options }));
  return { ...background, events, failures, outbox };
}

describe("upload of a reference image", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("answers after the queue has the image and before the server has it", async () => {
    const reply = Promise.withResolvers<void>();
    const { images, logic, outbox } = setup(() => reply.promise);

    await expect(logic.uploadImage(image)).resolves.toEqual({ staged: true });
    expect(await outbox.rows()).toHaveLength(1);
    expect(images.size).toBe(0);

    await logic.cleanup();
    reply.resolve();
    await vi.waitFor(async () => expect(await outbox.rows()).toEqual([]));
    expect(images.get(image.id)).toMatchObject({ bytesBase64: image.bytes });
  });

  it("keeps the queued image when the connection fails", async () => {
    const error = new Error("offline");
    const { events, failures, logic, outbox } = setup(() =>
      Promise.reject(error),
    );

    await logic.uploadImage(image);

    await vi.waitFor(() =>
      expect(events).toContainEqual({
        type: "referenceImageUploadFailed",
        imageId: image.id,
        willRetry: true,
      }),
    );
    expect(failures()).toEqual([
      {
        error,
        context: "image-support:upload-reference-image",
        errorClass: "yellow",
      },
    ]);
    expect(await outbox.rows()).toHaveLength(1);
  });

  it("drops a refused image from the queue", async () => {
    const refused = new Error("image refused", {
      cause: { context: new Response(null, { status: 400 }) },
    });
    const { failures, logic, outbox } = setup(() => Promise.reject(refused));

    await expect(logic.uploadImage(image)).resolves.toEqual({ staged: true });

    await vi.waitFor(() => expect(outbox.deletedIds).toHaveLength(1));
    expect(await outbox.rows()).toEqual([]);
    expect(failures()).toEqual([
      {
        error: refused,
        context: "image-support:upload-reference-image",
        errorClass: "red",
      },
    ]);
  });

  it("reports a refused image that cannot leave the queue", async () => {
    const refused = new Error("image refused", {
      cause: { context: new Response(null, { status: 400 }) },
    });
    const { events, failures, logic, outbox } = setup(() =>
      Promise.reject(refused),
    );
    await outbox.refuseDeletes();

    await logic.uploadImage(image);

    await vi.waitFor(() =>
      expect(failures()).toEqual([
        {
          error: refused,
          context: "image-support:upload-reference-image",
          errorClass: "red",
        },
        {
          error: expect.objectContaining({
            message: expect.stringContaining("storage is closed"),
          }),
          context: "image-support:delete-rejected-image",
          errorClass: "yellow",
        },
      ]),
    );
    expect(events).toContainEqual({
      type: "referenceImageUploadFailed",
      imageId: image.id,
      willRetry: false,
    });
  });
});
