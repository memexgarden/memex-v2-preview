import { vi } from "vitest";
import { TestCloudFunctionsService } from "@/features/cloud-functions/services/test-cloud-functions-service";
import type { SaveOutboxStorageInterface } from "@/features/save-outbox/storage/types";
import { ImageSupportBackgroundLogic } from "./image-support-background-logic";

/** A stored image, as the server double keeps the request that it accepted. */
export type StoredImage = Record<string, unknown> & { bytesBase64: string };

/**
 * The real image Logic with a double of the Memex server. The double keeps each
 * image that it accepts, so a test reads the stored images. `answer` can hold
 * or reject a request. Without `saveOutbox`, no upload can wait for a retry.
 */
export function createTestImageSupportBackground({
  userId = "user-1",
  answer = async () => undefined,
  saveOutbox,
}: {
  userId?: string;
  answer?: () => Promise<unknown>;
  saveOutbox?: Pick<
    SaveOutboxStorageInterface,
    "enqueueSaveRequest" | "deleteSaveRequest"
  >;
} = {}) {
  // The test DOM decodes no image, so the server gets the original to compress.
  vi.stubGlobal(
    "Image",
    class {
      onerror?: () => void;
      set src(_url: string) {
        queueMicrotask(() => this.onerror?.());
      }
    },
  );
  const images = new Map<string, StoredImage>();
  const cloudFunctions = new TestCloudFunctionsService();
  const storeImage = async (input?: Record<string, unknown>) => {
    await answer();
    const image = input as StoredImage & { id: string };
    images.set(image.id, image);
    return { entity: { contentEntityId: image.id, type: "image" } };
  };
  cloudFunctions.setMockResponse("upload-image", storeImage);
  const captureError = vi.fn();
  const logic = new ImageSupportBackgroundLogic({
    services: {
      auth: {
        getCurrentUser: async () => ({ uid: userId }),
        getCurrentSession: async () => ({ accessToken: "token" }),
      },
      cloudFunctions,
      errorHandling: { captureError },
      runtimeConfig: { publicOrigin: "https://memex.test" },
    },
    storage: { imageSupport: {}, saveOutbox },
  } as never);
  return { logic, images, captureError };
}
