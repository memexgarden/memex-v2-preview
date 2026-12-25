// @vitest-environment happy-dom
import { locks } from "node:worker_threads";
import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { AnnotationEntity } from "@app/common/features/page-interactions/types";
import type { CoreBackgroundModules } from "@/features/core/live/background-worker/types";
import { makePageInteractionsRpc } from "@/features/page-interactions/logic/test-page-interactions-rpc";
import { GlobalUIBackgroundLogic } from "../logic/global-ui-background-logic";
import type { UnsavedAnnotationSaveEntry } from "./annotation-save-types";
import {
  buildAnnotationEntity,
  buildPageEntity,
  buildTestUser,
  setupGlobalUILogicTest,
} from "./test-fixtures/global-ui-harness";

const buildNote = (text: string) => ({
  type: "doc",
  content: [{ type: "paragraph", content: [{ type: "text", text }] }],
});

function buildDraft(annotationId: string): UnsavedAnnotationSaveEntry {
  return {
    annotationId,
    targetContentId: "page-1",
    noteEntity: {
      ...buildAnnotationEntity(annotationId, "Draft", {
        content: buildNote("Draft"),
        user_id: "u",
      }),
      unsaved: true,
    } as AnnotationEntity & { unsaved: true },
    relatedContentIds: [],
    unsavedReferences: [],
    tag_ids: [],
    isUpdate: false,
    savedAt: 1,
  };
}

/** The real UI and background Logic. Only the server answer is a double. */
async function setup(params: {
  malformedAnswerFor?: string;
  drafts?: UnsavedAnnotationSaveEntry[];
}) {
  const background = makePageInteractionsRpc(undefined, locks);
  const { annotationBackups } = background;
  background.callFunction.mockImplementation(async (_name, input) => {
    const { data } = input as { data: { id: string } };
    return { entities: data.id === params.malformedAnswerFor ? [null] : [] };
  });
  await Effect.runPromise(
    annotationBackups.setUnsavedAnnotationSaves({
      entries: params.drafts ?? [],
    }),
  );
  const { globalLogic, logger } = await setupGlobalUILogicTest({
    initialUser: buildTestUser({ id: "u" }),
    modules: {
      pageInteractions: background.logic,
      globalUI: new GlobalUIBackgroundLogic({
        globalUIStorage: annotationBackups,
      } as never),
      errorHandling: { events: new EventEmitter(), remoteInterface: {} },
      onboarding: { events: new EventEmitter(), remoteInterface: {} },
    } as unknown as CoreBackgroundModules,
  });
  globalLogic.addContentEntitiesToCache([
    { ...buildPageEntity("page-1"), unsaved: true } as never,
  ]);
  const errors: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") errors.push(event.message);
  });
  return {
    globalLogic,
    logger,
    errors,
    draftIds: async () => {
      const values = await background.localArea.get(
        "memex-unsaved-annotation-saves-v1",
      );
      const [stored] = Object.values(values) as {
        entries: UnsavedAnnotationSaveEntry[];
      }[];
      return (stored?.entries ?? []).map((entry) => entry.annotationId);
    },
  };
}

it("keeps the note as a draft when a step throws after the save was accepted", async () => {
  const { globalLogic, errors, draftIds } = await setup({
    malformedAnswerFor: "note-1",
  });
  const note = buildNote("First text");
  const saved = await globalLogic.saveNoteToPage(note, "page-1", "note-1");
  expect(saved).toBe("note-1");
  await vi.waitFor(() =>
    expect(errors).toEqual([expect.stringContaining("We saved it to local")]),
  );
  expect(await draftIds()).toEqual(["note-1"]);
  expect(globalLogic["hasInFlightSourceContentSave"]("page-1")).toBe(false);
});

it("shows the error when a step throws before the save is sent", async () => {
  const { globalLogic, errors } = await setup({});
  const malformed = { type: "doc", content: [null] } as never;
  await expect(
    globalLogic.saveNoteToPage(malformed, "page-1", "note-1", false, {
      skipAutoSourceReference: true,
    }),
  ).rejects.toThrow();
  expect(errors).toEqual([
    expect.stringContaining("Error saving note to page: "),
  ]);
});

it("continues with the next draft when a step throws after a retry", async () => {
  const { globalLogic, draftIds } = await setup({
    malformedAnswerFor: "note-1",
    drafts: [buildDraft("note-1"), buildDraft("note-2")],
  });
  expect(await globalLogic.retryUnsavedAnnotationSaves()).toEqual({
    succeeded: ["note-2"],
    failed: ["note-1"],
  });
  expect(await draftIds()).toEqual([]);
});

it("logs a stored draft that it cannot show", async () => {
  // Stored data of an older version can miss the references.
  const broken = { ...buildDraft("note-1"), unsavedReferences: null } as never;
  const { globalLogic, logger } = await setup({ drafts: [broken] });
  await globalLogic.loadUnsavedAnnotationSavesFromLocalStorage();
  expect(logger.entries).toContainEqual(
    expect.objectContaining({
      message: "Failed to load unsaved annotation saves",
    }),
  );
});
