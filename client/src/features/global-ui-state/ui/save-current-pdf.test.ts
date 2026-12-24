import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import {
  holdCloudCalls,
  savedPdfAnswer,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

const pdfUrl = (id: string) => `https://example.com/${id}.pdf`;
type SavedPdf = { data: { url: string } };

/**
 * The real app with its background and database, and one PDF that is open and
 * not saved. Only the cloud function that saves an item is a double, so these
 * tests check the requests and the page. They do not check the stored rows. The
 * scenarios `content-viewer/save-local-pdf.e2e.ts` and
 * `auth/switch-account-during-reader-save.e2e.ts` check the stored PDF with the
 * real server.
 */
async function setup(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  const { cloud, globalLogic } = app;
  const saves = holdCloudCalls<SavedPdf>(cloud, "save-content-entity");
  const requests = vi.spyOn(cloud, "callFunction");
  const open = (id: string) => {
    const pdf = {
      id,
      type: "pdf",
      title: "Paper",
      url: pdfUrl(id),
      created_at: 1,
      updated_at: 1,
      unsaved: true,
    } as PdfContentEntity & { unsaved: true };
    globalLogic.addContentEntitiesToCache([pdf]);
    globalLogic.setCurrentContentEntity(id);
  };
  const id: string = crypto.randomUUID();
  open(id);
  const save = () =>
    globalLogic.saveCurrentPage().then(
      () => "saved",
      (error: Error) => error.message,
    );
  /** The account whose token the save request had. */
  const savingAccount = () => {
    const token = requests.mock.calls.find(
      ([name]) => String(name) === "save-content-entity",
    )?.[2]?.accessToken;
    return [app.first, app.second].find(
      (session) => session.access_token === token,
    )?.user.id;
  };
  const answerSave = async (index = 0) => {
    const { input, reply } = await saves.next(index);
    const saved = savedPdfAnswer(input.data);
    reply.resolve(saved);
    return saved.entity.id;
  };
  return {
    ...app,
    id,
    saves,
    open,
    save,
    answerSave,
    savingAccount,
    requestedUrls: () => saves.calls.map(({ input }) => input.data.url),
    pdf: (key: string) =>
      globalLogic.state.contentEntities[key] as
        (PdfContentEntity & { unsaved?: boolean }) | undefined,
    signInOtherAccount: async () => {
      await app.switchTo(app.second);
      globalLogic.acceptAuthenticatedUser(app.secondUser);
    },
  };
}

it("shows the saved PDF in the place of the unsaved one", async () => {
  const app = await setup();
  const saving = app.save();
  const savedId = await app.answerSave();

  expect(await saving).toBe("saved");
  expect(app.globalLogic.state.currentContentEntity).toBe(savedId);
  expect(app.savingAccount()).toBe(app.firstUser.id);
  expect(app.pdf(savedId)?.unsaved).toBe(false);
  expect(app.pdf(app.id)).toBeUndefined();
}, 30_000);

it("keeps a PDF that was saved for the previous account out of the next one", async () => {
  const app = await setup();
  const saving = app.save();
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.answerSave();

  expect(await saving).toBe("Your account changed.");
  expect(app.savingAccount()).toBe(app.firstUser.id);
  expect(app.pdf(savedId)).toBeUndefined();
  expect(app.globalLogic.state.currentContentEntity).toBe(app.id);
  expect(app.pdf(app.id)?.unsaved).toBe(true);
}, 30_000);

it("does not save a PDF in the account that signed in during its upload", async () => {
  const app = await setup();
  const upload = Promise.withResolvers<undefined>();
  const uploading = vi.fn(() => upload.promise);
  app.globalLogic.setCurrentPdfUnsavedReference(Effect.promise(uploading));
  const saving = app.save();
  await vi.waitFor(() => expect(uploading).toHaveBeenCalled());
  await app.signInOtherAccount();

  upload.resolve(undefined);

  expect(await saving).toBe("Your account changed.");
  expect(app.saves.calls).toEqual([]);
}, 30_000);

it("shows the saved PDF when the user loads during the save", async () => {
  const app = await setup({ signedOut: true });
  const saving = app.save();
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  const savedId = await app.answerSave();

  expect(await saving).toBe("saved");
  expect(app.pdf(savedId)?.unsaved).toBe(false);
}, 30_000);

it("does not leave another PDF that opened during the save", async () => {
  const app = await setup();
  const saving = app.save();
  await app.saves.next();
  const other: string = crypto.randomUUID();
  app.open(other);

  const savedId = await app.answerSave();

  expect(await saving).toBe("saved");
  expect(app.globalLogic.state.currentContentEntity).toBe(other);
  expect(app.pdf(savedId)?.unsaved).toBe(false);
}, 30_000);

it("shows the PDF as unsaved again when the save fails", async () => {
  const app = await setup();
  const saving = app.save();
  const { reply } = await app.saves.next();

  reply.reject(new Error("offline"));

  expect(await saving).toBe("offline");
  expect(app.pdf(app.id)?.unsaved).toBe(true);
}, 30_000);

it("finishes the save after the page closes", async () => {
  const app = await setup();
  const saving = app.save();
  await app.saves.next();

  await app.globalLogic.cleanup();
  await app.answerSave();

  expect(await saving).toBe("saved");
  expect(app.requestedUrls()).toEqual([pdfUrl(app.id)]);
}, 30_000);

it("tells both callers when the save of a PDF fails, and sends one request", async () => {
  const app = await setup();
  const first = app.save();
  const { reply } = await app.saves.next();
  const second = app.save();

  reply.reject(new Error("offline"));

  expect(await Promise.all([first, second])).toEqual(["offline", "offline"]);
  expect(app.saves.calls).toHaveLength(1);
  expect(app.pdf(app.id)?.unsaved).toBe(true);
}, 30_000);

it("saves another PDF while the first save runs", async () => {
  const app = await setup();
  const first = app.save();
  await app.saves.next(0);
  const other: string = crypto.randomUUID();
  app.open(other);
  const second = app.save();
  await app.saves.next(1);

  const firstId = await app.answerSave(0);
  const secondId = await app.answerSave(1);

  expect(await Promise.all([first, second])).toEqual(["saved", "saved"]);
  expect(app.requestedUrls()).toEqual([pdfUrl(app.id), pdfUrl(other)]);
  expect(app.pdf(firstId)?.unsaved).toBe(false);
  expect(app.globalLogic.state.currentContentEntity).toBe(secondId);
}, 30_000);

it("does not save a PDF that opens after a second save of the first one", async () => {
  const app = await setup();
  const first = app.save();
  await app.saves.next();
  const second = app.save();
  const other: string = crypto.randomUUID();
  app.open(other);

  await app.answerSave();

  expect(await Promise.all([first, second])).toEqual(["saved", "saved"]);
  expect(app.requestedUrls()).toEqual([pdfUrl(app.id)]);
  expect(app.pdf(other)?.unsaved).toBe(true);
}, 30_000);
