import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import {
  CONTENT_ID,
  makePageInteractionsRpc,
} from "./test-page-interactions-rpc";

/** A server that replaces the stored note with each save, as the real one does. */
function setup() {
  const f = makePageInteractionsRpc();
  let stored: { text?: string; private?: boolean } = { text: "first" };
  const answer = async (name: unknown, input: unknown) => {
    if (name === "set-annotation-private") {
      const { isPrivate } = input as { isPrivate: boolean };
      stored = { ...stored, private: isPrivate };
    } else {
      const { data } = input as { data: typeof stored };
      stored = { text: data.text, private: data.private };
    }
    return {};
  };
  const save = (text: string, isPrivate?: true) =>
    f.logic.saveAnnotationWithRelationships({
      annotationId: CONTENT_ID,
      expectedUserId: "u",
      annotationMetadata: { text, ...(isPrivate && { private: true }) },
      tag_ids: [],
      isUpdate: true,
    });
  const setPrivate = (isPrivate: boolean) =>
    f.logic.setAnnotationPrivate({ annotationId: CONTENT_ID, isPrivate });
  return {
    ...f,
    answer,
    save,
    setPrivate,
    goOnline: () => f.callFunction.mockImplementation(answer),
    note: () => stored,
  };
}

it("keeps a note private when an older queued save is replayed", async () => {
  const f = setup();
  await expect(f.save("queued")).rejects.toThrow("offline");
  f.goOnline();
  await f.setPrivate(true);
  await f.logic.replayQueuedSaveRequests();
  expect(f.note()).toEqual({ text: "queued", private: true });
  expect(await f.outbox.rows()).toEqual([]);
  await f.logic.cleanup();
});

it("keeps a note public when an older queued save was private", async () => {
  const f = setup();
  await expect(f.save("queued", true)).rejects.toThrow("offline");
  f.goOnline();
  await f.setPrivate(false);
  await f.logic.replayQueuedSaveRequests();
  expect(f.note().private).not.toBe(true);
  await f.logic.cleanup();
});

it("sets the note private after a save that is still running", async () => {
  const f = setup();
  let finishSave = () => undefined as void;
  const saveStarted = new Promise<void>((started) => {
    f.callFunction.mockImplementation(async (name, input) => {
      if (name !== "set-annotation-private") {
        started();
        await new Promise<void>((resolve) => (finishSave = resolve));
      }
      return f.answer(name, input);
    });
  });
  const saving = f.save("running");
  await saveStarted;
  const changing = f.setPrivate(true);
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(f.callFunction).toHaveBeenCalledOnce();
  finishSave();
  await Promise.all([saving, changing]);
  expect(f.note()).toEqual({ text: "running", private: true });
  await f.logic.cleanup();
});

it("keeps the queued privacy when the change fails", async () => {
  const f = setup();
  await expect(f.save("queued")).rejects.toThrow("offline");
  await expect(f.setPrivate(true)).rejects.toThrow("offline");
  f.goOnline();
  await f.logic.replayQueuedSaveRequests();
  expect(f.note()).toEqual({ text: "queued", private: undefined });
  await f.logic.cleanup();
});

it("reports a queued privacy that cannot come back after a failed change", async () => {
  const f = setup();
  await expect(f.save("queued")).rejects.toThrow("offline");
  const enqueue = f.outbox.storage.enqueueSaveRequest;
  vi.spyOn(f.outbox.storage, "enqueueSaveRequest")
    .mockImplementationOnce(enqueue)
    .mockReturnValueOnce(
      Effect.sync(() => {
        throw new Error("storage failed");
      }),
    );
  await expect(f.setPrivate(true)).rejects.toThrow("offline");
  expect(f.captureError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "storage failed" }),
    expect.objectContaining({
      context: "page-interactions:restore-queued-privacy",
    }),
  );
  await f.logic.cleanup();
});

it("does not send the change when the queued save cannot be updated", async () => {
  const f = setup();
  await expect(f.save("queued")).rejects.toThrow("offline");
  f.goOnline();
  f.callFunction.mockClear();
  vi.spyOn(f.outbox.storage, "enqueueSaveRequest").mockReturnValueOnce(
    Effect.fail(new Error("storage failed")),
  );
  await expect(f.setPrivate(true)).rejects.toThrow("storage failed");
  expect(f.callFunction).not.toHaveBeenCalled();
  await f.logic.cleanup();
});

it("changes the privacy of the draft of this note only", async () => {
  const f = setup();
  const draft = (annotationId: string) => ({
    annotationId,
    targetContentId: "page-1",
    noteEntity: { id: annotationId, user_id: "u" },
    unsavedReferences: [],
    tag_ids: [],
    isUpdate: true,
    savedAt: 1,
  });
  await Effect.runPromise(
    f.annotationBackups.setUnsavedAnnotationSaves({
      entries: [draft(CONTENT_ID), draft("other")],
    } as never),
  );
  f.goOnline();
  const privacy = async () => {
    const drafts = (await f.annotationBackups.getUnsavedAnnotationSaves()) as {
      entries: { noteEntity: { private?: boolean } }[];
    };
    return drafts.entries.map((entry) => entry.noteEntity.private);
  };
  await f.setPrivate(true);
  expect(await privacy()).toEqual([true, undefined]);
  await f.setPrivate(false);
  expect(await privacy()).toEqual([undefined, undefined]);
  await f.logic.cleanup();
});

it("finishes the change and reports it when the draft update throws", async () => {
  const f = setup();
  f.goOnline();
  vi.spyOn(f.annotationBackups, "setDraftPrivacy").mockReturnValue(
    Effect.sync(() => {
      throw new Error("bad draft");
    }),
  );
  await f.setPrivate(true);
  expect(f.note().private).toBe(true);
  expect(f.captureError).toHaveBeenCalledWith(
    expect.objectContaining({ message: "bad draft" }),
    expect.objectContaining({
      context: "page-interactions:update-draft-privacy",
    }),
  );
  await f.logic.cleanup();
});
