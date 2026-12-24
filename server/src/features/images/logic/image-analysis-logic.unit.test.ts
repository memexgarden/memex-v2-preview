import { expect, it } from "vitest";
import { createRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import type { BackendServicesModules } from "../../core/types";
import { ImagesService } from "../services/images-service";
import { ImagesStorage } from "../storage/images-storage";
import { ImageAnalysisLogic } from "./image-analysis-logic";

function createLogic(storedPaths: string[]) {
  const requested: string[] = [];
  const downloaded: string[] = [];
  const images = new ImagesService({
    fetch: async (input) => {
      requested.push(String(input));
      if (requested.length === 1) throw new TypeError("fetch failed");
      return new Response("unavailable", { status: 503 });
    },
    outbound: {
      fetchResponse: async () => {
        throw new Error("The test allows no outbound request");
      },
    },
  });
  const storage = new ImagesStorage({
    openObjectReads: () => ({
      download: async ({ path }: { path: string }) => {
        downloaded.push(path);
        return storedPaths.includes(path)
          ? {
              data: new Blob(["stored"], { type: "image/png; charset=binary" }),
              error: null,
            }
          : { data: null, error: { code: "NoSuchKey" } };
      },
    }),
  } as unknown as ConstructorParameters<typeof ImagesStorage>[0]);
  const logic = new ImageAnalysisLogic({
    services: {
      images,
      runtimeConfig: createRuntimeConfig({
        environment: {
          useEmulator: true,
          mode: "test",
          publicOrigin: "https://memex.test",
        },
        localPublicImageFunctionBaseUrl: "https://memex.test",
      }),
      openRouter: {} as BackendServicesModules["openRouter"],
    },
    storage,
  });
  return { logic, requested, downloaded };
}

it("reads the stored image when each transform URL fails", async () => {
  const { logic, requested, downloaded } = createLogic(["user/photo"]);

  await expect(
    logic.downloadTransformedStorageImage({ path: "images/user/photo" }),
  ).resolves.toEqual({
    bytesBase64: Buffer.from("stored").toString("base64"),
    mimeType: "image/png",
  });
  expect(requested.length).toBeGreaterThan(1);
  expect(downloaded).toEqual(["images/user/photo", "user/photo"]);
});

it("reports the last HTTP status when no copy of the image exists", async () => {
  const { logic } = createLogic([]);

  await expect(
    logic.analyzeTransformedStorageImage({ path: "images/user/photo" }),
  ).rejects.toThrow("Failed to fetch transformed storage image (status 503)");
});
