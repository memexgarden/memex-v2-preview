// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  buildPageEntity,
  buildTestUser,
} from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
import { AccountChangedError } from "@/features/core/utils/require-current-account";
import { setupDashboardLogicTest } from "./test-dashboard-logic";

type UploadImageInput = {
  id: string;
  mimeType: string;
  expectedUserId?: string;
  fileName: string;
  description: string;
  sourceTitle: string;
  progressEventId: string;
};

function pngFile(name: string, type = "image/png") {
  return new File([new Uint8Array([137, 80, 78, 71])], name, { type });
}

function pdfFile(name: string, type = "application/pdf") {
  return new File([new TextEncoder().encode("%PDF-1.4\n%%EOF")], name, {
    type,
  });
}

/** Remote fakes for the drop import: each upload waits until the test settles it. */
function createDropRemote() {
  let nextId = 0;
  const uploads: {
    input: UploadImageInput;
    resolve: () => void;
    reject: (error: unknown) => void;
  }[] = [];
  const savedPdfs: ContentEntity[] = [];
  let failPdfUpload: Error | null = null;
  return {
    uploads,
    savedPdfs,
    failPdfUploadWith: (error: Error) => {
      failPdfUpload = error;
    },
    remote: {
      pageInteractions: {
        generateContentId: async () => `content-${++nextId}`,
        uploadPdfSourceForIngestion: async () => {
          if (failPdfUpload) throw failPdfUpload;
          return null;
        },
        saveContentEntity: async ({ data }: { data: { title?: string } }) => {
          const entity = buildPageEntity(`saved-pdf-${savedPdfs.length + 1}`, {
            title: data.title,
          });
          savedPdfs.push(entity);
          return entity;
        },
      },
      imageSupport: {
        uploadImage: (input: UploadImageInput) =>
          new Promise((resolve, reject) => {
            uploads.push({
              input,
              resolve: () => resolve({ id: input.id }),
              reject,
            });
          }),
      },
    },
  };
}

async function waitFor(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  throw new Error("The expected state did not come");
}

describe("DashboardLogic dropped files", () => {
  it("shows an error and uploads nothing for a file it cannot import", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    await logic.uploadDroppedFiles([
      new File(["Notes"], "notes.txt", { type: "text/plain" }),
    ]);

    expect(emitted).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file.",
      },
    ]);
    expect(drop.uploads).toEqual([]);
    expect(logic.state.pendingImageUploads).toBe(0);
  });

  it("uploads dropped images with their detected type and counts them while they upload", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles(
      [pngFile("Diagram.PNG", ""), pngFile("photo.jpg", "image/jpg")],
      "user-1",
    );
    expect(logic.state.pendingImageUploads).toBe(2);
    await waitFor(() => drop.uploads.length === 2);

    expect(drop.uploads.map((upload) => upload.input)).toEqual([
      {
        id: "content-1",
        bytes: expect.anything(),
        mimeType: "image/png",
        expectedUserId: "user-1",
        fileName: "Diagram.PNG",
        description: "Diagram.PNG",
        sourceTitle: "Diagram.PNG",
        progressEventId: "pending-image-upload:content-1",
      },
      {
        id: "content-2",
        bytes: expect.anything(),
        mimeType: "image/jpeg",
        expectedUserId: "user-1",
        fileName: "photo.jpg",
        description: "photo.jpg",
        sourceTitle: "photo.jpg",
        progressEventId: "pending-image-upload:content-2",
      },
    ]);
    expect(emitted).toEqual([
      {
        type: "dashboardImageUploadStarted",
        tempId: "pending-image-upload:content-1",
        contentEntityId: "content-1",
        previewUrl: "data:image/png;base64,iVBORw==",
        fileName: "Diagram.PNG",
        createdAt: expect.any(Number),
        progress: 0,
      },
      {
        type: "dashboardImageUploadStarted",
        tempId: "pending-image-upload:content-2",
        contentEntityId: "content-2",
        previewUrl: "data:image/jpeg;base64,iVBORw==",
        fileName: "photo.jpg",
        createdAt: expect.any(Number),
        progress: 0,
      },
    ]);

    drop.uploads[0].resolve();
    drop.uploads[1].resolve();
    await done;

    expect(emitted.slice(2)).toEqual([
      {
        type: "dashboardImageUploadCompleted",
        tempId: "pending-image-upload:content-1",
      },
      {
        type: "dashboardImageUploadCompleted",
        tempId: "pending-image-upload:content-2",
      },
    ]);
    expect(logic.state.pendingImageUploads).toBe(0);
  });

  it("uploads a dropped image for the current account when the drop names none", async () => {
    const drop = createDropRemote();
    const { logic, globalLogic } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles([pngFile("map.gif", "image/gif")]);
    await waitFor(() => drop.uploads.length === 1);
    drop.uploads[0].resolve();
    await done;

    expect(globalLogic.state.user).toBeTruthy();
    expect(drop.uploads[0].input).toMatchObject({
      expectedUserId: globalLogic.state.user?.id,
      mimeType: "image/gif",
    });
  });

  it("reports one failed upload with its error and keeps the other uploads", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles([
      pngFile("a.webp", "image/webp"),
      pngFile("b.svg", ""),
    ]);
    await waitFor(() => drop.uploads.length === 2);
    expect(drop.uploads[1].input.mimeType).toBe("image/svg+xml");
    drop.uploads[0].reject(new Error("Image is too large"));
    drop.uploads[1].resolve();
    await done;

    expect(emitted.slice(2)).toEqual([
      {
        type: "dashboardImageUploadFailed",
        tempId: "pending-image-upload:content-1",
        errorMessage: "Image is too large",
      },
      {
        type: "dashboardImageUploadCompleted",
        tempId: "pending-image-upload:content-2",
      },
      {
        type: "showError",
        errorCategory: "red",
        message: "Failed to import dropped file: Image is too large",
      },
    ]);
    expect(logic.state.pendingImageUploads).toBe(0);
  });

  it("names the count and the first error when several uploads fail", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles([pngFile("a.png"), pngFile("b.png")]);
    await waitFor(() => drop.uploads.length === 2);
    drop.uploads[0].reject(new Error("Upload quota reached"));
    drop.uploads[1].reject(new Error("Network error"));
    await done;

    expect(emitted.at(-1)).toEqual({
      type: "showError",
      errorCategory: "red",
      message:
        "Failed to import 2 dropped files. First error: Upload quota reached",
    });
  });

  it("cancels the upload card and rejects when the account changed during the upload", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles([pngFile("a.png")], "user-1");
    await waitFor(() => drop.uploads.length === 1);
    drop.uploads[0].reject(new AccountChangedError());

    await expect(done).rejects.toMatchObject({
      message:
        "Your account changed. Check which account is signed in, then try again.",
    });
    expect(emitted.slice(1)).toEqual([
      {
        type: "dashboardImageUploadCancelled",
        tempId: "pending-image-upload:content-1",
      },
    ]);
    expect(logic.state.pendingImageUploads).toBe(0);
  });

  it("cancels the upload card when the account changed after the server took the image", async () => {
    const drop = createDropRemote();
    const { logic, globalLogic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles([pngFile("a.png")]);
    await waitFor(() => drop.uploads.length === 1);
    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "next-user" }));
    drop.uploads[0].resolve();
    await done;

    expect(
      emitted.filter(({ type }) => type.startsWith("dashboardImage")).slice(1),
    ).toEqual([
      {
        type: "dashboardImageUploadCancelled",
        tempId: "pending-image-upload:content-1",
      },
    ]);
  });

  it("imports a dropped PDF into the library and the global cache", async () => {
    const drop = createDropRemote();
    const { logic, globalLogic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    await logic.uploadDroppedFiles([pdfFile("attention.pdf")]);

    expect(drop.savedPdfs).toHaveLength(1);
    const [saved] = drop.savedPdfs;
    expect(emitted).toEqual([
      {
        type: "dashboardPdfImportStarted",
        tempId: "pending-pdf-import:content-1",
        fileName: "attention.pdf",
        createdAt: expect.any(Number),
      },
      {
        type: "dashboardPdfImportMetadataReady",
        tempId: "pending-pdf-import:content-1",
        metadata: expect.objectContaining({ title: "attention.pdf" }),
      },
      {
        type: "dashboardPdfImportCompleted",
        tempId: "pending-pdf-import:content-1",
        entity: saved,
      },
      {
        type: "showError",
        errorCategory: "green",
        message: "Imported PDF into Memex.",
      },
    ]);
    expect(globalLogic.state.contentEntities[saved.id]).toMatchObject({
      id: saved.id,
      title: "attention.pdf",
    });
  });

  it("names the PDF count after a drop of several PDFs", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    await logic.uploadDroppedFiles([pdfFile("a.pdf"), pdfFile("b.PDF", "")]);

    expect(emitted.at(-1)).toEqual({
      type: "showError",
      errorCategory: "green",
      message: "Imported 2 PDFs into Memex.",
    });
  });

  it("reports a failed PDF import on its card and in an error message", async () => {
    const drop = createDropRemote();
    drop.failPdfUploadWith(new Error("PDF upload failed"));
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    await logic.uploadDroppedFiles([pdfFile("attention.pdf")]);

    expect(emitted.slice(2)).toEqual([
      {
        type: "dashboardPdfImportFailed",
        tempId: "pending-pdf-import:content-1",
        errorMessage: "PDF upload failed",
      },
      {
        type: "showError",
        errorCategory: "red",
        message: "Failed to import dropped file: PDF upload failed",
      },
    ]);
  });

  it("imports no PDF for a drop that names the expected user", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    await logic.uploadDroppedFiles([pdfFile("attention.pdf")], "user-1");

    expect(emitted).toEqual([
      {
        type: "showError",
        errorCategory: "red",
        message: "Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file.",
      },
    ]);
    expect(drop.savedPdfs).toEqual([]);
  });

  it("finishes the upload and reports it after the dashboard closes (Rule W)", async () => {
    const drop = createDropRemote();
    const { logic, emitted } = await setupDashboardLogicTest({
      remote: drop.remote,
    });

    const done = logic.uploadDroppedFiles([pngFile("a.png")]);
    await waitFor(() => drop.uploads.length === 1);
    await logic.cleanup();
    drop.uploads[0].reject(new Error("Network error"));
    await done;

    expect(emitted.slice(1)).toEqual([
      {
        type: "dashboardImageUploadFailed",
        tempId: "pending-image-upload:content-1",
        errorMessage: "Network error",
      },
      {
        type: "showError",
        errorCategory: "red",
        message: "Failed to import dropped file: Network error",
      },
    ]);
  });
});
