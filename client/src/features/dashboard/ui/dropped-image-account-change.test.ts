import { expect, it, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { uploadDashboardDroppedFiles } from "./dashboard-dropped-files-upload";

/** The real app while it reads a dropped image. Only the cloud is a double. */
async function dropImage() {
  // The background takes the network when it starts.
  vi.stubGlobal("fetch", async () => new Response(null, { status: 200 }));
  const app = await setupSharedReadApp();
  const { cloud, globalLogic } = app;
  // Node cannot compress an image, so the upload uses this function.
  const uploads = holdCloudCalls<{ id: string }>(cloud, "upload-image");
  const emitted: ExtUIEvent["type"][] = [];
  globalLogic.events.listen((event) => {
    emitted.push(event.type);
  });
  const file = new File(["image"], "photo.png", { type: "image/png" });
  const reading = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const read = file.arrayBuffer.bind(file);
  file.arrayBuffer = async () => {
    reading.resolve();
    await release.promise;
    return read();
  };
  const done = runBoundaryEffect(
    uploadDashboardDroppedFiles(
      {
        bgModules: app.bgModules,
        globalLogic,
        getEvents: () => globalLogic.events,
        addActiveImageUploads: () => undefined,
        removeActiveImageUploads: () => undefined,
      },
      [file],
    ),
  );
  await reading.promise;
  return {
    /** The dashboard does not know the new account yet. */
    signInInOtherTab: () => app.switchTo(app.second),
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    async finishRead() {
      release.resolve();
      // A wrong upload would wait for its reply.
      await Promise.race([done, uploads.next()]);
    },
    async finishUpload() {
      const { input, reply } = await uploads.next();
      const entity = { type: "image", contentEntityId: input.id };
      reply.resolve({ success: true, entity });
      await done;
    },
    uploaded: () => uploads.calls,
    results: () =>
      emitted.filter(
        (type) =>
          type === "showError" || type.startsWith("dashboardImageUpload"),
      ),
  };
}

it("does not show or upload a dropped image after another account signs in", async () => {
  const drop = await dropImage();
  await drop.signInOtherAccount();
  await drop.finishRead();

  expect(drop.uploaded()).toEqual([]);
  expect(drop.results()).toEqual([]);
}, 30_000);

it("removes the card of a dropped image when the upload refuses the new account first", async () => {
  const drop = await dropImage();
  await drop.signInInOtherTab();
  await drop.finishRead();

  expect(drop.uploaded()).toEqual([]);
  expect(drop.results()).toEqual([
    "dashboardImageUploadStarted",
    "dashboardImageUploadCancelled",
  ]);
}, 30_000);

it("does not show an image that was uploaded for the previous account", async () => {
  const drop = await dropImage();
  await drop.finishRead();
  await drop.signInOtherAccount();
  await drop.finishUpload();

  expect(drop.uploaded()).toHaveLength(1);
  expect(drop.results()).not.toContain("dashboardImageUploadCompleted");
  expect(drop.results().at(-1)).toBe("dashboardImageUploadCancelled");
}, 30_000);
