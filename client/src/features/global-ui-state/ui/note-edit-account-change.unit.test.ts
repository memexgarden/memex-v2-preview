// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import { GlobalUIBackgroundLogic } from "../logic/global-ui-background-logic";
import type { UnsavedAnnotationSavesStorage } from "./annotation-save-types";
import {
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

const DRAFTS_ENTRY = "memex-unsaved-annotation-saves-v1";
const PAGE = { ...buildPageEntity("page-1"), unsaved: true };
const owner = buildTestUser({ id: "u" });
const nextUser = buildTestUser({ id: "next-user" });

const buildNote = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

/** The real UI, background and draft storage. Only the server is a double. */
async function setup() {
  const background = makePageInteractionsRpc(undefined, locks);
  const answers: PromiseWithResolvers<unknown>[] = [];
  background.callFunction.mockImplementation(() => {
    const answer = Promise.withResolvers<unknown>();
    answers.push(answer);
    return answer.promise;
  });
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  const reports: string[] = [];
  errorEvents.listen((event) => {
    if (event.type === "captureError") reports.push(event.options!.context!);
  });
  const modules = {
    pageInteractions: background.logic,
    globalUI: new GlobalUIBackgroundLogic({
      globalUIStorage: background.annotationBackups,
    } as never),
    errorHandling: { events: errorEvents, remoteInterface: {} },
    onboarding: { events: new EventEmitter(), remoteInterface: {} },
  } as unknown as CoreBackgroundModules;
  /** A new view on the same device. */
  const openView = async (initialUser: typeof owner) =>
    (await setupGlobalUILogicTest({ initialUser, modules })).globalLogic;
  const globalLogic = await openView(owner);
  globalLogic.addContentEntitiesToCache([PAGE as never]);
  const drafts = async () => {
    const stored = (await background.localArea.get(DRAFTS_ENTRY))[DRAFTS_ENTRY];
    return (
      (stored as UnsavedAnnotationSavesStorage | undefined)?.entries ?? []
    ).map((entry) => ({
      id: entry.annotationId,
      user: entry.noteEntity.user_id,
      text: /(First|Second) text/.exec(JSON.stringify(entry.noteEntity))?.[0],
      pages: entry.unsavedReferences.map(
        ({ clientReferenceId }) => clientReferenceId,
      ),
    }));
  };
  /** Edits the note while its first save waits for the server. */
  const editTwice = async () => {
    const save = (text: string, isUpdate: boolean) =>
      globalLogic.saveNoteToPage(buildNote(text), "page-1", "note-1", isUpdate);
    const first = save("First text", false);
    await vi.waitFor(() => expect(answers).toHaveLength(1));
    const second = save("Second text", true);
    return { first, second };
  };
  return {
    answers,
    background,
    drafts,
    editTwice,
    globalLogic,
    openView,
    reports,
  };
}

const SECOND_EDIT = {
  id: "note-1",
  user: "u",
  text: "Second text",
  pages: ["page-1"],
};

it("keeps a waiting edit for its account when the first save fails after an account change", async () => {
  const { answers, drafts, editTwice, globalLogic, openView } = await setup();
  const { first, second } = await editTwice();

  globalLogic.acceptAuthenticatedUser(nextUser);
  answers[0]!.reject(new Error("offline"));
  await Promise.all([first, second]);

  expect(await drafts()).toEqual([SECOND_EDIT]);
  const nextView = await openView(nextUser);
  await nextView.loadUnsavedAnnotationSavesFromLocalStorage();
  expect(nextView.state.contentEntities["note-1"]).toBeUndefined();
  expect(await nextView.retryUnsavedAnnotationSaves()).toEqual({
    succeeded: [],
    failed: [],
  });

  const ownerView = await openView(owner);
  await ownerView.loadUnsavedAnnotationSavesFromLocalStorage();
  expect(ownerView.state.contentEntities["note-1"]).toMatchObject({
    localSaveFailed: true,
  });
  const retry = ownerView.retryUnsavedAnnotationSaves();
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]!.resolve({ entities: [] });
  expect(await retry).toEqual({ succeeded: ["note-1"], failed: [] });
  expect(await drafts()).toEqual([]);
});

it("keeps the later text when the first save sends a PDF that took long to upload", async () => {
  const { answers, background, drafts, globalLogic } = await setup();
  const pdf = { ...PAGE, id: "pdf-1", type: "pdf" };
  globalLogic.addContentEntitiesToCache([pdf as never]);
  globalLogic.setCurrentContentEntity("pdf-1");
  const upload = Promise.withResolvers<void>();
  globalLogic.setCurrentPdfUnsavedReference(
    Effect.promise(() => upload.promise).pipe(
      Effect.as({ clientReferenceId: "pdf-1", entity: pdf as never }),
    ),
  );
  const save = (text: string, isUpdate: boolean) =>
    globalLogic.saveNoteToPage(buildNote(text), "pdf-1", "note-1", isUpdate);
  const first = save("First text", false);
  const second = save("Second text", true);
  const submittedAt = Date.now();
  await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(submittedAt));
  upload.resolve();
  await vi.waitFor(() => expect(answers).toHaveLength(1));

  globalLogic.acceptAuthenticatedUser(nextUser);
  answers[0]!.reject(new Error("offline"));
  await Promise.all([first, second]);

  const laterText = [{ ...SECOND_EDIT, pages: ["pdf-1"] }];
  expect(await drafts()).toEqual(laterText);
  // The device sends the first text again when the owner is back.
  const replay = background.logic.replayQueuedSaveRequests();
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]!.resolve({ entities: [] });
  await replay;
  expect(await background.outbox.rows()).toEqual([]);
  expect(await drafts()).toEqual(laterText);
});

it("keeps a waiting edit when the first save succeeds after an account change", async () => {
  const { answers, drafts, editTwice, globalLogic } = await setup();
  const { first, second } = await editTwice();

  globalLogic.acceptAuthenticatedUser(nextUser);
  answers[0]!.resolve({ entities: [] });
  await Promise.all([first, second]);

  expect(answers).toHaveLength(1);
  expect(await drafts()).toEqual([SECOND_EDIT]);
});

it("shows the kept edit when the server has the text of the first save", async () => {
  const { answers, background, editTwice, globalLogic, openView } =
    await setup();
  const { first, second } = await editTwice();
  globalLogic.acceptAuthenticatedUser(nextUser);
  answers[0]!.resolve({ entities: [] });
  await Promise.all([first, second]);
  const saved = {
    id: "note-1",
    type: "annotation",
    user_id: "u",
    content: buildNote("First text"),
    tag_ids: [],
  };
  Object.assign(background.logic.remoteInterface, {
    getReferencesForContentId: async () => ({
      contentEntities: [saved],
      rootReferenceIds: ["note-1"],
      tagEntities: [],
    }),
  });

  const ownerView = await openView(owner);
  await ownerView.loadNotesForContentId("page-1", true);

  expect(ownerView.state.notesLoadStateByContentEntityId["page-1"]).toBe(
    "success",
  );
  const shown = ownerView.state.contentEntities["note-1"];
  expect(shown).toMatchObject({ localSaveFailed: true });
  expect(JSON.stringify(shown)).toContain("Second text");
});

it("keeps a new note when the account changes before the note has an ID", async () => {
  const { answers, drafts, globalLogic } = await setup();
  const saving = globalLogic.saveNoteToPage(buildNote("First text"), "page-1");
  globalLogic.acceptAuthenticatedUser(nextUser);
  const noteId = await saving;

  expect(answers).toEqual([]);
  expect(await drafts()).toEqual([
    { id: noteId, user: "u", text: "First text", pages: ["page-1"] },
  ]);
});

it("reports a waiting edit that the device cannot store", async () => {
  const { answers, background, editTwice, globalLogic, reports } =
    await setup();
  const { first, second } = await editTwice();
  const refused = expect(second).rejects.toThrow("The disk is full");

  globalLogic.acceptAuthenticatedUser(nextUser);
  background.localArea.set = async () => {
    throw new Error("The disk is full");
  };
  answers[0]!.resolve({ entities: [] });
  await Promise.all([first, refused]);

  expect(reports).toContain("global-ui-state:note-draft-account-change");
});
