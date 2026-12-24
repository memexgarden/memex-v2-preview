import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { EnqueueSaveRequestParams } from "@/features/save-outbox/storage/types";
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

/** The real image Logic. The double of the outbox keeps the queued uploads. */
function setup({
  answer,
  deleteError,
}: { answer?: () => Promise<unknown>; deleteError?: Error } = {}) {
  const queued = new Map<string, EnqueueSaveRequestParams>();
  const background = createTestImageSupportBackground({
    answer,
    saveOutbox: {
      enqueueSaveRequest: (request) =>
        Effect.sync(() => {
          const id = `request-${queued.size + 1}`;
          queued.set(id, request);
          return {
            ...request,
            id,
            createdAt: request.now,
            updatedAt: request.now,
          };
        }),
      deleteSaveRequest: (id) =>
        deleteError
          ? Effect.fail(deleteError)
          : Effect.sync(() => void queued.delete(id)),
    },
  });
  const events: ImageSupportEvent[] = [];
  background.logic.events.listen((event) => void events.push(event));
  const failures = () =>
    background.captureError.mock.calls
      .filter(([, options]) => !options.context.includes("local-compression"))
      .map(([error, options]) => ({ error, ...options }));
  return { ...background, events, failures, queued };
}

describe("upload of a reference image", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("answers after the queue has the image and before the server has it", async () => {
    const reply = Promise.withResolvers<void>();
    const { images, logic, queued } = setup({ answer: () => reply.promise });

    await expect(logic.uploadImage(image)).resolves.toEqual({ staged: true });
    expect(queued.size).toBe(1);
    expect(images.size).toBe(0);

    await logic.cleanup();
    reply.resolve();
    await vi.waitFor(() => expect(queued.size).toBe(0));
    expect(images.get(image.id)).toMatchObject({ bytesBase64: image.bytes });
  });

  it("keeps the queued image when the connection fails", async () => {
    const error = new Error("offline");
    const { events, failures, logic, queued } = setup({
      answer: () => Promise.reject(error),
    });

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
    expect(queued.size).toBe(1);
  });

  it("reports a refused image that cannot leave the queue", async () => {
    const refused = new Error("image refused", {
      cause: { context: new Response(null, { status: 400 }) },
    });
    const deleteError = new Error("storage is closed");
    const { events, failures, logic } = setup({
      answer: () => Promise.reject(refused),
      deleteError,
    });

    await logic.uploadImage(image);

    await vi.waitFor(() =>
      expect(failures()).toEqual([
        {
          error: refused,
          context: "image-support:upload-reference-image",
          errorClass: "red",
        },
        {
          error: deleteError,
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
