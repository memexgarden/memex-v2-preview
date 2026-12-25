import { readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { uploadDashboardDroppedFiles } from "./dashboard-dropped-files-upload";

runOnTestServer();

const PICTURE = new URL("../../../files/icons/logo-16.png", import.meta.url);

/** The real app while it reads a dropped image. The server saves the image. */
async function dropImage() {
  const app = await setupSharedReadApp();
  const { globalLogic } = app;
  // Node cannot compress an image, so the upload uses this function.
  const cloud = watchCloudCalls(app);
  const upload = cloud.holdAnswer("upload-image");
  const emitted: ExtUIEvent["type"][] = [];
  globalLogic.events.listen((event) => {
    emitted.push(event.type);
  });
  const file = new File([await readFile(PICTURE)], "photo.png", {
    type: "image/png",
  });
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
      await Promise.race([done, upload.reached]);
    },
    async finishUpload() {
      await upload.reached;
      upload.release();
      await done;
    },
    uploads: () => cloud.calls.filter((name) => name === "upload-image"),
    savedTypes: async () => ({
      first: await cloud.savedTypes(app.first.user.id),
      second: await cloud.savedTypes(app.second.user.id),
    }),
    storedFiles: async () => ({
      first: await cloud.storedFiles(app.first.user.id),
      second: await cloud.storedFiles(app.second.user.id),
    }),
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

  expect(drop.uploads()).toEqual([]);
  expect(await drop.savedTypes()).toEqual({ first: [], second: [] });
  expect(drop.results()).toEqual([]);
}, 30_000);

it("removes the card of a dropped image when the upload refuses the new account first", async () => {
  const drop = await dropImage();
  await drop.signInInOtherTab();
  await drop.finishRead();

  expect(drop.uploads()).toEqual([]);
  expect(await drop.savedTypes()).toEqual({ first: [], second: [] });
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

  expect(await drop.savedTypes()).toEqual({ first: ["image"], second: [] });
  expect(await drop.storedFiles()).toEqual({
    first: [expect.objectContaining({ mimeType: "image/png" })],
    second: [],
  });
  expect(drop.results()).toEqual([
    "dashboardImageUploadStarted",
    "dashboardImageUploadCancelled",
  ]);
}, 30_000);
