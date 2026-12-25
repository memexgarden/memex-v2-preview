import { expect, it, vi } from "vitest";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { uploadDashboardDroppedFiles } from "./dashboard-dropped-files-upload";

const UPLOAD_URL = "https://storage.example/pdf-upload";

/** The real app during the import of a dropped PDF. Only the cloud and the file server are doubles. */
async function dropPdf(options?: { isOtherAccountSignedIn?: boolean }) {
  // The background takes the network when it starts.
  vi.stubGlobal("fetch", async () => new Response(null, { status: 200 }));
  const app = await setupSharedReadApp();
  const { cloud, globalLogic } = app;
  const uploads = holdCloudCalls(cloud, "prepare-pdf-source-upload");
  const saves = holdCloudCalls<{ data: object }>(cloud, "save-content-entity");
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
      [new File(["%PDF-1.7"], "paper.pdf", { type: "application/pdf" })],
    ),
  );
  return {
    uploads,
    saves,
    done,
    allowUpload: async () => {
      const { reply } = await uploads.next();
      reply.resolve({
        bucket: "pdf-assets",
        temporaryUploadId: crypto.randomUUID(),
        storagePath: "pending/paper.pdf",
        signedUploadUrl: UPLOAD_URL,
      });
    },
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
  await drop.uploads.next();
  await drop.signInOtherAccount();
  await drop.allowUpload();
  // A wrong save would wait for its reply.
  await Promise.race([drop.done, drop.saves.next()]);

  expect(drop.saves.calls).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);

it("does not show a PDF that was saved for the previous account", async () => {
  const drop = await dropPdf();
  await drop.allowUpload();
  const { input, reply } = await drop.saves.next();
  await drop.signInOtherAccount();
  const entity = { ...input.data, id: crypto.randomUUID() };
  reply.resolve({ entity, entities: [entity], isNew: true });
  await drop.done;

  expect(drop.cachedPdfs()).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);

it("shows no failure when the save refuses the new account first", async () => {
  const drop = await dropPdf();
  await drop.uploads.next();
  await drop.signInInOtherTab();
  await drop.allowUpload();
  // A wrong save would wait for its reply.
  await Promise.race([drop.done, drop.saves.next()]);

  expect(drop.saves.calls).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);

it("does not upload a dropped PDF to the account of another tab", async () => {
  const drop = await dropPdf({ isOtherAccountSignedIn: true });
  // A wrong upload would wait for its reply.
  await Promise.race([drop.done, drop.uploads.next()]);

  expect(drop.uploads.calls).toEqual([]);
  expect(drop.results()).toEqual([REMOVED_CARD]);
}, 30_000);
