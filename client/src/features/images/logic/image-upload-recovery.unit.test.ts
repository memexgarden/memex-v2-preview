import { afterEach, describe, expect, it, vi } from "vitest";
import { ONE_PIXEL_PNG } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { createOutbox } from "@/features/page-interactions/logic/test-save-outbox";
import { createTestImageSupportBackground } from "./test-image-support-background";
import type { ImageSupportEvent } from "./types";

const image = {
  id: "5d3f2f0e-6f0b-4c5b-9a43-0d6a6f6f1c11",
  ...ONE_PIXEL_PNG,
  isReference: true,
  skipContentEntitySave: true,
  recoverable: true,
} as const;

/** The real image Logic and the real outbox in its own browser page. */
async function setup(failure?: Error) {
  const outbox = createOutbox();
  const background = await createTestImageSupportBackground(outbox.storage);
  const upload = background.holdUpload();
  if (failure) void upload.reached.then(() => upload.fail(failure));
  const events: ImageSupportEvent[] = [];
  background.logic.events.listen((event) => void events.push(event));
  const failures = () =>
    background.captureError.mock.calls
      .filter(([, options]) => !options?.context?.includes("local-compression"))
      .map(([error, options]) => ({ error, ...options }));
  return { ...background, events, failures, outbox, upload };
}

describe("upload of a reference image", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("answers after the queue has the image and before the server has it", async () => {
    const { files, logic, outbox, pathOf, savedTypes, upload } = await setup();

    await expect(logic.uploadImage(image)).resolves.toEqual({ staged: true });
    expect(await outbox.rows()).toHaveLength(1);
    expect(await files()).toEqual([]);

    await logic.cleanup();
    upload.release();
    await vi.waitFor(async () => expect(await outbox.rows()).toEqual([]));
    expect(await files()).toEqual([
      { name: pathOf(image.id), ...ONE_PIXEL_PNG },
    ]);
    expect(await savedTypes()).toEqual([]);
  });

  it("keeps the queued image when the connection fails", async () => {
    const error = new Error("offline");
    const { events, failures, files, logic, outbox } = await setup(error);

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
    expect(await files()).toEqual([]);
  });

  it("drops a refused image from the queue", async () => {
    const refused = new Error("image refused", {
      cause: { context: new Response(null, { status: 400 }) },
    });
    const { failures, logic, outbox } = await setup(refused);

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
    const { events, failures, logic, outbox } = await setup(refused);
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
