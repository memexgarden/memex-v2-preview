import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import { watchCloudCalls } from "./test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";
import { publishPdf } from "./test-fixtures/test-pdf";

runOnTestServer();

/**
 * The real app with its background, server and database, and one PDF that is
 * open and not saved. Each save waits for the test before it goes to the server.
 */
async function setup(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  const { globalLogic } = app;
  const server = watchCloudCalls(app);
  const saves = server.holdEach("save-content-entity");
  const urls = new Map<string, string>();
  const open = async (id: string) => {
    urls.set(id, await publishPdf(id));
    const pdf = {
      id,
      type: "pdf",
      title: "Paper",
      url: urls.get(id),
      created_at: 1,
      updated_at: 1,
      unsaved: true,
    } as PdfContentEntity & { unsaved: true };
    globalLogic.addContentEntitiesToCache([pdf]);
    globalLogic.setCurrentContentEntity(id);
  };
  const id: string = crypto.randomUUID();
  await open(id);
  const save = () =>
    globalLogic.saveCurrentPage().then(
      () => "saved",
      (error: Error) => error.message,
    );
  /** The PDFs that the account has in the database. */
  const storedPdfs = async (userId = app.firstUser.id) =>
    (await server.saved(userId)).map(({ id, metadata }) => ({
      id,
      url: metadata.url,
    }));
  /** The server stores the PDF of the request. Returns its new ID. */
  const finishSave = async (index = 0) => {
    const { input, release } = await saves.next(index);
    const { url } = input.data as { url: string };
    const find = async () =>
      (await storedPdfs()).find((stored) => stored.url === url)?.id;
    expect(await find()).toBeUndefined();
    release();
    await expect.poll(find, { timeout: 10_000 }).toBeDefined();
    return (await find())!;
  };
  return {
    ...app,
    id,
    saves,
    open,
    save,
    finishSave,
    storedPdfs,
    storedUrls: async () => (await storedPdfs()).map(({ url }) => url),
    urlOf: (key: string) => urls.get(key),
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
  const savedId = await app.finishSave();

  expect(await saving).toBe("saved");
  expect(app.globalLogic.state.currentContentEntity).toBe(savedId);
  expect(await app.storedPdfs(app.secondUser.id)).toEqual([]);
  expect(app.pdf(savedId)?.unsaved).toBe(false);
  expect(app.pdf(app.id)).toBeUndefined();
}, 30_000);

it("keeps a PDF that was saved for the previous account out of the next one", async () => {
  const app = await setup();
  const saving = app.save();
  await app.saves.next();
  await app.signInOtherAccount();

  const savedId = await app.finishSave();

  expect(await saving).toBe(
    "Your account changed. Check which account is signed in, then try again.",
  );
  expect(await app.storedPdfs(app.secondUser.id)).toEqual([]);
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

  expect(await saving).toBe(
    "Your account changed. Check which account is signed in, then try again.",
  );
  expect(app.saves.requests).toEqual([]);
}, 30_000);

it("shows the saved PDF when the user loads during the save", async () => {
  const app = await setup({ signedOut: true });
  const saving = app.save();
  await app.saves.next();
  app.globalLogic.acceptAuthenticatedUser(app.firstUser);

  const savedId = await app.finishSave();

  expect(await saving).toBe("saved");
  expect(app.pdf(savedId)?.unsaved).toBe(false);
}, 30_000);

it("does not leave another PDF that opened during the save", async () => {
  const app = await setup();
  const saving = app.save();
  await app.saves.next();
  const other: string = crypto.randomUUID();
  await app.open(other);

  const savedId = await app.finishSave();

  expect(await saving).toBe("saved");
  expect(app.globalLogic.state.currentContentEntity).toBe(other);
  expect(app.pdf(savedId)?.unsaved).toBe(false);
}, 30_000);

it("shows the PDF as unsaved again when the save fails", async () => {
  const app = await setup();
  const saving = app.save();
  const { fail } = await app.saves.next();

  fail(new Error("offline"));

  expect(await saving).toBe("offline");
  expect(app.pdf(app.id)?.unsaved).toBe(true);
}, 30_000);

it("finishes the save after the page closes", async () => {
  const app = await setup();
  const saving = app.save();
  await app.saves.next();

  await app.globalLogic.cleanup();
  await app.finishSave();

  expect(await saving).toBe("saved");
  expect(await app.storedUrls()).toEqual([app.urlOf(app.id)]);
}, 30_000);

it("tells both callers when the save of a PDF fails, and sends one request", async () => {
  const app = await setup();
  const first = app.save();
  const { fail } = await app.saves.next();
  const second = app.save();

  fail(new Error("offline"));

  expect(await Promise.all([first, second])).toEqual(["offline", "offline"]);
  expect(app.saves.requests).toHaveLength(1);
  expect(app.pdf(app.id)?.unsaved).toBe(true);
}, 30_000);

it("saves another PDF while the first save runs", async () => {
  const app = await setup();
  const first = app.save();
  await app.saves.next(0);
  const other: string = crypto.randomUUID();
  await app.open(other);
  const second = app.save();
  await app.saves.next(1);

  const firstId = await app.finishSave(0);
  const secondId = await app.finishSave(1);

  expect(await Promise.all([first, second])).toEqual(["saved", "saved"]);
  expect((await app.storedUrls()).toSorted()).toEqual(
    [app.urlOf(app.id), app.urlOf(other)].toSorted(),
  );
  expect(app.pdf(firstId)?.unsaved).toBe(false);
  expect(app.globalLogic.state.currentContentEntity).toBe(secondId);
}, 30_000);

it("does not save a PDF that opens after a second save of the first one", async () => {
  const app = await setup();
  const first = app.save();
  await app.saves.next();
  const second = app.save();
  const other: string = crypto.randomUUID();
  await app.open(other);

  await app.finishSave();

  expect(await Promise.all([first, second])).toEqual(["saved", "saved"]);
  expect(await app.storedUrls()).toEqual([app.urlOf(app.id)]);
  expect(app.pdf(other)?.unsaved).toBe(true);
}, 30_000);
