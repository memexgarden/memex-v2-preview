import { readFileSync } from "node:fs";
import { Effect } from "effect";
import { expect, it, onTestFinished } from "vitest";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { createImagesService } from "../../core/live/create-images-service";
import { openObjectStorage } from "../../core/live/object-storage";
import { createTestBackend } from "../../core/tests/api";
import { createTestBackendServices } from "../../core/tests/test-services";
import { ImagesStorage } from "../storage/images-storage";
import { ImageAnalysisLogic } from "./image-analysis-logic";

const image = readFileSync(
  new URL(
    "../../tiktok/testing/post-detail-7603570874620382478.avatar-medium.jpg",
    import.meta.url,
  ),
);
// Nothing listens here, so each transform request fails.
const UNREACHABLE_ORIGIN = "http://127.0.0.1:1";

it("reads the stored image when the transform endpoint is unreachable", async () => {
  const backend = await createTestBackend();
  const objects = openObjectStorage({
    publicOrigin: backend.stack.baseUrl,
    serviceKey: backend.stack.serviceRoleKey,
    fetch,
  });
  const storagePath = `images/avatars/${crypto.randomUUID()}`;
  onTestFinished(async () => {
    await objects.objectStorage.remove({
      bucket: "images",
      paths: [storagePath],
    });
    await backend.close();
  });
  const { error } = await objects.objectStorage.upload({
    bucket: "images",
    path: storagePath,
    body: image,
    contentType: "image/jpeg",
  });
  if (error) throw error;

  const services = createTestBackendServices({ db: backend.serviceClient });
  const logic = new ImageAnalysisLogic({
    services: {
      ...services,
      images: createImagesService({
        fetch,
        outbound: services.safeOutboundRequests,
      }),
      runtimeConfig: createRuntimeConfig({
        environment: {
          useEmulator: true,
          mode: "test",
          publicOrigin: UNREACHABLE_ORIGIN,
        },
        localPublicImageFunctionBaseUrl: UNREACHABLE_ORIGIN,
      }),
    },
    storage: new ImagesStorage({ db: backend.serviceClient, ...objects }),
  });

  await expect(
    Effect.runPromise(
      logic.downloadTransformedStorageImage({ path: storagePath }),
    ),
  ).resolves.toEqual({
    mimeType: "image/jpeg",
    bytesBase64: image.toString("base64"),
  });
  await expect(
    Effect.runPromise(
      logic.analyzeTransformedStorageImage({
        path: `images/avatars/${crypto.randomUUID()}`,
      }),
    ),
  ).rejects.toThrow("Failed to fetch transformed storage image");
});
