import { expect, it, vi } from "vitest";
import type { PdfContentEntity } from "@app/common/features/page-interactions/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "./test-fixtures/shared-read-app";

type SavedPdf = { data: Partial<PdfContentEntity> };

/**
 * The real app with its background and database, and one PDF that is open and
 * not saved. Only the cloud function that saves an item is a double. As on the
 * server, the token of the request decides which account gets the item.
 */
async function setup(options?: { signedOut?: boolean }) {
  const app = await setupSharedReadApp(options);
  const { cloud, globalLogic, sql } = app;
  const saves = holdCloudCalls<SavedPdf>(cloud, "save-content-entity");
  const requests = vi.spyOn(cloud, "callFunction");
  const open = (id: string) => {
    const pdf = {
      id,
      type: "pdf",
      title: "Paper",
      url: `https://example.com/${id}.pdf`,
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
  const answerSave = async () => {
    const { input, reply } = await saves.next();
    const token = requests.mock.calls.find(
      ([name]) => String(name) === "save-content-entity",
    )?.[2]?.accessToken;
    const owner = [app.first, app.second].find(
      (session) => session.access_token === token,
    )!.user.id;
    const savedId: string = crypto.randomUUID();
    await sql.query(
      "insert into public.content_entities (id, type, external_id, metadata) values ($1::uuid, 'pdf', $1::uuid::text, jsonb_build_object('url', $2::text))",
      [savedId, input.data.url],
    );
    await sql.query(
      "insert into public.user_content_entities (user_id, content_id, content_type) values ($1, $2, 'pdf')",
      [owner, savedId],
    );
    const entity = {
      type: "pdf",
      created_at: 1,
      updated_at: 1,
      ...input.data,
      id: savedId,
    };
    reply.resolve({ entity, entities: [entity], isNew: true });
    return savedId;
  };
  const ownersOf = async (savedId: string) => {
    const { rows } = await sql.query<{ user_id: string }>(
      "select user_id from public.user_content_entities where content_id = $1",
      [savedId],
    );
    return rows.map((row) => row.user_id);
  };
  return {
    ...app,
    id,
    saves,
    open,
    save,
    answerSave,
    ownersOf,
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
  expect(await app.ownersOf(savedId)).toEqual([app.firstUser.id]);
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
  expect(await app.ownersOf(savedId)).toEqual([app.firstUser.id]);
  expect(app.pdf(savedId)).toBeUndefined();
  expect(app.globalLogic.state.currentContentEntity).toBe(app.id);
  expect(app.pdf(app.id)?.unsaved).toBe(true);
}, 30_000);

it("does not save a PDF in the account that signed in during its upload", async () => {
  const app = await setup();
  const upload = Promise.withResolvers<undefined>();
  const uploading = vi.fn(() => upload.promise);
  app.globalLogic.setCurrentPdfUnsavedReference(uploading);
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
