import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import {
  CONTENT_ID,
  makePageInteractionsRpc,
} from "./test-page-interactions-rpc";

const PAGE_ID = "3b0e2a52-6a37-5a0c-9d3a-0a4e2f6b7c11";
const OTHER_NOTE_ID = "9d5f7c1e-2f44-5a7b-8c0d-1b2a3c4d5e6f";

type SentPayload = {
  kind?: string;
  data?: { id: string; text: string };
};

/** A server that keeps the notes it saved and forgets the ones it deleted. */
function setup() {
  const f = makePageInteractionsRpc();
  const notes = new Map<string, string>();
  const answer = async (name: unknown, input: unknown) => {
    const payload = input as SentPayload;
    if (name === "delete-content-entity") {
      const deleted = [...notes.keys()];
      notes.clear();
      return {
        deletedAnnotationContentIds: deleted,
        deletedSelectorContentIds: [],
        deletedPageContentIds: [],
      };
    }
    if (payload.data) notes.set(payload.data.id, payload.data.text);
    return {};
  };
  const goOnline = () => f.callFunction.mockImplementation(answer);
  const save = (text: string, annotationId = CONTENT_ID) =>
    f.logic.saveAnnotationWithRelationships({
      annotationId,
      expectedUserId: "u",
      annotationMetadata: { text },
      relatedContentIds: [PAGE_ID],
      tag_ids: [],
      isUpdate: true,
    });
  const deleteFailsWith = (error: Error) =>
    f.callFunction.mockImplementation(async (name, input) => {
      if (name === "delete-content-entity") throw error;
      return answer(name, input);
    });
  const addDraft = (annotationId: string, targetContentId: string) =>
    Effect.runPromise(
      f.annotationBackups.setUnsavedAnnotationSaves({
        entries: [
          {
            annotationId,
            targetContentId,
            noteEntity: { id: annotationId, user_id: "u" },
            unsavedReferences: [],
            tag_ids: [],
            isUpdate: true,
            savedAt: 1,
          },
        ],
        change: { userId: "u", annotationId, savedAt: 1, remove: false },
      } as never),
    );
  const draftIds = async () => {
    const stored = (await f.annotationBackups.getUnsavedAnnotationSaves()) as {
      entries: { annotationId: string }[];
    } | null;
    return (stored?.entries ?? []).map((entry) => entry.annotationId);
  };
  const queuedTexts = async () =>
    (await f.outbox.rows()).map(
      (row) => (row.payload as SentPayload).data?.text,
    );
  return {
    ...f,
    notes,
    goOnline,
    save,
    deleteFailsWith,
    addDraft,
    draftIds,
    queuedTexts,
  };
}

const throwing = (message: string) => () =>
  Effect.sync(() => {
    throw new Error(message);
  });

const refused = (status = 403) =>
  new Error("refused", {
    cause: { context: new Response(null, { status }) },
  });

it("does not bring a deleted note back when its queued save is replayed", async () => {
  const { logic, notes, goOnline, save, outbox } = setup();
  await expect(save("queued")).rejects.toThrow("offline");
  goOnline();
  await logic.deleteAnnotation({ annotationContentId: CONTENT_ID });
  await logic.replayQueuedSaveRequests();
  expect([...notes]).toEqual([]);
  expect(await outbox.rows()).toEqual([]);
  await logic.cleanup();
});

it("does not bring the notes of a deleted page back", async () => {
  const { logic, notes, goOnline, save, outbox } = setup();
  await expect(save("queued")).rejects.toThrow("offline");
  await expect(save("never sent", OTHER_NOTE_ID)).rejects.toThrow("offline");
  goOnline();
  // The server knows one of the two notes.
  notes.set(CONTENT_ID, "first text");
  await logic.deletePage({ pageId: PAGE_ID });
  await logic.replayQueuedSaveRequests();
  expect([...notes]).toEqual([]);
  expect(await outbox.rows()).toEqual([]);
  await logic.cleanup();
});

it("removes only the draft of a deleted note", async () => {
  const { logic, goOnline, addDraft, draftIds } = setup();
  await addDraft(CONTENT_ID, PAGE_ID);
  await addDraft(OTHER_NOTE_ID, PAGE_ID);
  goOnline();
  await logic.deleteAnnotation({ annotationContentId: CONTENT_ID });
  expect(await draftIds()).toEqual([OTHER_NOTE_ID]);
  await logic.cleanup();
});

it("removes only the drafts of a deleted page", async () => {
  const { logic, goOnline, addDraft, draftIds } = setup();
  await addDraft(CONTENT_ID, PAGE_ID);
  await addDraft(OTHER_NOTE_ID, "another-page");
  goOnline();
  await logic.deletePage({ pageId: PAGE_ID });
  expect(await draftIds()).toEqual([OTHER_NOTE_ID]);
  await logic.cleanup();
});

it.each([401, 403, 429])(
  "keeps the queued save and the draft when the server refuses the delete with %i",
  async (status) => {
    const f = setup();
    await expect(f.save("queued")).rejects.toThrow("offline");
    await f.addDraft(CONTENT_ID, PAGE_ID);
    f.deleteFailsWith(refused(status));
    await expect(
      f.logic.deleteAnnotation({ annotationContentId: CONTENT_ID }),
    ).rejects.toThrow("refused");
    expect(await f.draftIds()).toEqual([CONTENT_ID]);
    await f.logic.replayQueuedSaveRequests();
    expect([...f.notes]).toEqual([[CONTENT_ID, "queued"]]);
    await f.logic.cleanup();
  },
);

it("reports a queued save that cannot come back after a refused delete", async () => {
  const f = setup();
  await expect(f.save("queued")).rejects.toThrow("offline");
  f.deleteFailsWith(refused());
  vi.spyOn(f.outbox.storage, "enqueueSaveRequest").mockImplementation(
    throwing("storage failed"),
  );
  await expect(
    f.logic.deleteAnnotation({ annotationContentId: CONTENT_ID }),
  ).rejects.toThrow("refused");
  expect(f.captureError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "storage failed" }),
    expect.objectContaining({
      context: "page-interactions:restore-queued-saves",
    }),
  );
  await f.logic.cleanup();
});

it.each([
  { answer: "is lost", error: new Error("connection lost") },
  { answer: "is a timeout", error: refused(408) },
])(
  "does not replay the save when the answer of the delete $answer",
  async ({ error }) => {
    const f = setup();
    await expect(f.save("queued")).rejects.toThrow("offline");
    await f.addDraft(CONTENT_ID, PAGE_ID);
    f.deleteFailsWith(error);
    await expect(
      f.logic.deleteAnnotation({ annotationContentId: CONTENT_ID }),
    ).rejects.toBe(error);
    await f.logic.replayQueuedSaveRequests();
    expect([...f.notes]).toEqual([]);
    // The text stays on the device for a manual retry.
    expect(await f.draftIds()).toEqual([CONTENT_ID]);
    await f.logic.cleanup();
  },
);

it.each([
  { how: "fails", removal: () => Effect.fail(new Error("storage failed")) },
  { how: "throws", removal: throwing("storage failed") },
])(
  "sends no page delete and keeps all saves when a removal $how",
  async ({ removal }) => {
    const f = setup();
    await expect(f.save("first")).rejects.toThrow("offline");
    await expect(f.save("second", OTHER_NOTE_ID)).rejects.toThrow("offline");
    f.goOnline();
    f.callFunction.mockClear();
    const remove = f.outbox.storage.deleteSaveRequest;
    let removals = 0;
    vi.spyOn(f.outbox.storage, "deleteSaveRequest").mockImplementation(
      (id, throwOnError) =>
        ++removals === 2 ? removal() : remove(id, throwOnError),
    );
    await expect(f.logic.deletePage({ pageId: PAGE_ID })).rejects.toThrow(
      "storage failed",
    );
    expect(f.callFunction).not.toHaveBeenCalled();
    expect((await f.queuedTexts()).sort()).toEqual(["first", "second"]);
    await f.logic.cleanup();
  },
);

it("finishes the delete and reports it when the draft cleanup throws", async () => {
  const f = setup();
  f.goOnline();
  vi.spyOn(f.annotationBackups, "removeDeletedDrafts").mockReturnValue(
    throwing("bad draft")(),
  );
  await f.logic.deleteAnnotation({ annotationContentId: CONTENT_ID });
  expect(f.captureError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "bad draft" }),
    expect.objectContaining({
      context: "page-interactions:clear-deleted-drafts",
    }),
  );
  await f.logic.cleanup();
});
