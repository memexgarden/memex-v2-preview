import { expect, it } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { newPdf } from "@/features/global-ui-state/ui/test-fixtures/test-pdf";
import { uploadDashboardDroppedFiles } from "./dashboard-dropped-files-upload";

runOnTestServer();

const SAVE = "save-content-entity";
const UPLOAD = "prepare-pdf-source-upload";

/** The real app with its server during the import of a dropped PDF. */
async function dropPdf(options?: { isOtherAccountSignedIn?: boolean }) {
  const app = await setupSharedReadApp();
  const { globalLogic } = app;
  const server = watchCloudCalls(app);
  const upload = server.holdRequest(UPLOAD);
  const save = server.holdAnswer(SAVE);
  const file = new File([await newPdf()], "paper.pdf", {
    type: "application/pdf",
  });
  const emitted: ExtUIEvent[] = [];
  globalLogic.events.listen((event) => {
    emitted.push(event);
  });
  /** The dashboard does not know the new account yet. */
  const signInInOtherTab = () => app.switchTo(app.second);
  if (options?.isOtherAccountSignedIn) await signInInOtherTab();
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
  return {
    upload,
    save,
    done,
    saveRequests: () => server.calls.filter((name) => name === SAVE),
    uploadRequests: () => server.calls.filter((name) => name === UPLOAD),
    storedByFirst: () => server.savedTypes(app.first.user.id),
    storedBySecond: () => server.savedTypes(app.second.user.id),
    signInInOtherTab,
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
    cachedPdfs: () =>
      Object.values(globalLogic.state.contentEntities).filter(
        (entity) => entity.type === "pdf",
      ),
    results: () =>
      emitted.filter(
        ({ type }) =>
          type === "showError" ||
          type === "dashboardPdfImportCompleted" ||
          type === "dashboardPdfImportCancelled" ||
          type === "dashboardPdfImportFailed",
      ),
  };
}

const REMOVED_CARD = {
  type: "dashboardPdfImportCancelled",
  tempId: expect.any(String),
};

it("does not save a dropped PDF for the account that signs in during the upload", async () => {
  const drop = await dropPdf();
  await drop.upload.reached;
  await drop.signInOtherAccount();
  drop.upload.release();
  // A wrong save would wait for its answer.
  await Promise.race([drop.done, drop.save.reached]);

  expect(drop.saveRequests()).toEqual([]);
  expect(await drop.storedBySecond()).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);

it("does not show a PDF that was saved for the previous account", async () => {
  const drop = await dropPdf();
  await drop.upload.reached;
  drop.upload.release();
  await drop.save.reached;
  await drop.signInOtherAccount();
  drop.save.release();
  await drop.done;

  expect(await drop.storedByFirst()).toEqual(["pdf"]);
  expect(await drop.storedBySecond()).toEqual([]);
  expect(drop.cachedPdfs()).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);

it("shows no failure when the save refuses the new account first", async () => {
  const drop = await dropPdf();
  await drop.upload.reached;
  await drop.signInInOtherTab();
  drop.upload.release();
  // A wrong save would wait for its answer.
  await Promise.race([drop.done, drop.save.reached]);

  expect(drop.saveRequests()).toEqual([]);
  expect(await drop.storedBySecond()).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);

it("does not upload a dropped PDF to the account of another tab", async () => {
  const drop = await dropPdf({ isOtherAccountSignedIn: true });
  // A wrong upload would wait for its release.
  await Promise.race([drop.done, drop.upload.reached]);

  expect(drop.uploadRequests()).toEqual([]);
  expect(await drop.storedBySecond()).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);
