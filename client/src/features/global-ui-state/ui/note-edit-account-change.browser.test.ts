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
  const openView = async (initialUser: typeof owner) =>
    (await setupGlobalUILogicTest({ initialUser, modules })).globalLogic;
  const { globalLogic, services } = await setupGlobalUILogicTest({
    initialUser: owner,
    modules,
  });
  const holdsTab = vi.spyOn(
    services.globalUIBrowser,
    "addBeforeUnloadListener",
  );
  const freesTab = vi.spyOn(
    services.globalUIBrowser,
    "removeBeforeUnloadListener",
  );
  globalLogic.addContentEntitiesToCache([PAGE as never]);
  const drafts = async () => {
    const stored = await background.outbox.localEntry(DRAFTS_ENTRY);
    if (!stored) return [];
    const { entries } = JSON.parse(stored) as UnsavedAnnotationSavesStorage;
    return entries.map((entry) => ({
      id: entry.annotationId,
      user: entry.noteEntity.user_id,
      text: /(First|Second) text/.exec(JSON.stringify(entry.noteEntity))?.[0],
      pages: entry.unsavedReferences.map(
        ({ clientReferenceId }) => clientReferenceId,
      ),
    }));
  };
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
    isTabHeld: () => holdsTab.mock.calls.length > freesTab.mock.calls.length,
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

  await vi.waitFor(async () => expect(await drafts()).toEqual([SECOND_EDIT]));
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

it("ends an edit that waited before the first save became slow", async () => {
  const { answers, drafts, globalLogic, isTabHeld } = await setup();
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
  upload.resolve();
  await vi.waitFor(() => expect(answers).toHaveLength(1));

  // The server has not answered the first save.
  expect(await Promise.all([first, second])).toEqual(["note-1", "note-1"]);
  expect(isTabHeld()).toBe(false);
  expect(await drafts()).toEqual([{ ...SECOND_EDIT, pages: ["pdf-1"] }]);

  answers[0]!.resolve({ entities: [] });
  await vi.waitFor(() => expect(answers).toHaveLength(2));
  answers[1]!.resolve({ entities: [] });
  await vi.waitFor(async () => expect(await drafts()).toEqual([]));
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

it("keeps a waiting edit when the account signs out", async () => {
  const { answers, drafts, editTwice, globalLogic } = await setup();
  const { first, second } = await editTwice();

  globalLogic.clearWebsiteAuthentication();
  answers[0]!.reject(new Error("offline"));
  await Promise.all([first, second]);

  expect(answers).toHaveLength(1);
  expect(await drafts()).toEqual([SECOND_EDIT]);
  expect(globalLogic.state.contentEntities["note-1"]).toBeUndefined();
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
  const { answers, background, globalLogic, reports } = await setup();
  const first = globalLogic.saveNoteToPage(
    buildNote("First text"),
    "page-1",
    "note-1",
  );
  await vi.waitFor(() => expect(answers).toHaveLength(1));
  await background.outbox.fillLocalStorage();
  // The draft replaces the one of the first text, so it must need more space.
  const second = globalLogic.saveNoteToPage(
    buildNote("Second text ".repeat(10_000)),
    "page-1",
    "note-1",
    true,
  );
  const refused = expect(second).rejects.toThrow("exceeded the quota");
  globalLogic.acceptAuthenticatedUser(nextUser);
  answers[0]!.resolve({ entities: [] });
  await Promise.all([first, refused]);

  expect(reports).toContain("global-ui-state:note-draft-account-change");
});
