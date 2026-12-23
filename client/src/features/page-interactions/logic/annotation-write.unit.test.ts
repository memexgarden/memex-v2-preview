import { Effect } from "effect";
import { expect, it, vi } from "vitest";
import type { GlobalUIUnsavedAnnotationSavesStorage } from "@/features/global-ui-state/storage/types";
import {
  CONTENT_ID,
  makePageInteractionsRpc as make,
} from "./test-page-interactions-rpc";

function note() {
  const f = make();
  const save = (text: string) =>
    f.logic.saveAnnotationWithRelationships({
      annotationId: CONTENT_ID,
      expectedUserId: "u",
      annotationMetadata: { text },
      tag_ids: [],
      isUpdate: true,
    });
  return { ...f, save };
}

function draft(
  userId: string,
): GlobalUIUnsavedAnnotationSavesStorage["entries"][number] {
  return {
    annotationId: CONTENT_ID,
    targetContentId: "page-1",
    noteEntity: {
      id: CONTENT_ID,
      type: "annotation",
      user_id: userId,
      text: "",
      content: { type: "doc", content: [] },
      tag_ids: [],
      created_at: 1,
      updated_at: 1,
      unsaved: true,
    },
    unsavedReferences: [],
    tag_ids: [],
    isUpdate: true,
    savedAt: 1,
  };
}

it("keeps a successful edit when outbox deletion fails", async () => {
  const { logic, save, outbox, callFunction, captureError } = note();
  await expect(save("old")).rejects.toThrow("offline");
  const error = new Error("delete failed");
  vi.spyOn(outbox.storage, "deleteSaveRequest").mockReturnValueOnce(
    Effect.fail(error),
  );
  callFunction.mockResolvedValue({});
  await save("new");
  expect(captureError).toHaveBeenCalledWith(error, expect.anything());
  await logic.replayQueuedSaveRequests();
  expect(callFunction).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("orders a live edit behind replay and keeps only the latest failed revision", async () => {
  const { logic, outbox, callFunction, annotationBackups, localArea, save } =
    note();
  await expect(save("old")).rejects.toThrow("offline");
  await expect(save("latest")).rejects.toThrow("offline");
  expect(await outbox.rows()).toMatchObject([
    { payload: { data: { text: "latest" } } },
  ]);
  const replayed = draft("u");
  const otherAccount = draft("other");
  await Effect.runPromise(
    annotationBackups.setUnsavedAnnotationSaves({
      entries: [replayed, otherAccount],
    }),
  );
  const gate = Promise.withResolvers<void>();
  callFunction.mockImplementationOnce(() => gate.promise.then(() => ({})));
  const replay = logic.replayQueuedSaveRequests();
  await vi.waitFor(() => expect(callFunction).toHaveBeenCalledTimes(3));
  const edit = save("new");
  callFunction.mockResolvedValueOnce({});
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(callFunction).toHaveBeenCalledTimes(3);
  gate.resolve();
  await Promise.all([replay, edit]);
  expect(await localArea.get("memex-unsaved-annotation-saves-v1")).toEqual({
    "memex-unsaved-annotation-saves-v1": { entries: [otherAccount] },
  });
  expect(callFunction.mock.calls[3]?.[1]).toMatchObject({
    data: { text: "new" },
  });
  expect(await outbox.rows()).toEqual([]);
  await logic.cleanup();
});

it("replays the newest edit when every outbox cleanup fails", async () => {
  const { logic, save, outbox, callFunction, captureError } = note();
  await expect(save("old")).rejects.toThrow("offline");
  const error = new Error("storage failed");
  const failure = Effect.fail(error);
  vi.spyOn(outbox.storage, "deleteSaveRequest").mockReturnValue(failure);
  vi.spyOn(outbox.storage, "markSaveRequestFailed").mockReturnValue(failure);
  callFunction.mockResolvedValue({});
  await save("new");
  expect(captureError).toHaveBeenCalledWith(error, expect.anything());
  vi.spyOn(Date, "now").mockReturnValue(Date.now() + 60 * 60 * 1000);
  await logic.replayQueuedSaveRequests();
  const sent = callFunction.mock.calls.map(
    ([, payload]) => (payload as { data: { text: string } }).data.text,
  );
  expect(sent[0]).toBe("old");
  expect(new Set(sent.slice(1))).toEqual(new Set(["new"]));
  await logic.cleanup();
});

it("sends no edit while the queue still holds an older one", async () => {
  const { logic, save, outbox, callFunction } = note();
  await expect(save("old")).rejects.toThrow("offline");
  const error = new Error("storage failed");
  vi.spyOn(outbox.storage, "enqueueSaveRequest").mockReturnValueOnce(
    Effect.fail(error),
  );
  await expect(save("new")).rejects.toThrow(error.message);
  expect(callFunction).toHaveBeenCalledTimes(1);
  callFunction.mockResolvedValue({});
  await save("new");
  expect(await outbox.rows()).toEqual([]);
  await logic.cleanup();
});

it("counts a malformed answer as a failure and continues with the next save", async () => {
  const { logic, outbox, callFunction, captureError, save } = note();
  await expect(save("queued")).rejects.toThrow("offline");
  const page = { data: { url: "https://example.com" } };
  await expect(logic.saveContentEntity(page)).rejects.toThrow("offline");
  // Two saves of the same millisecond have no fixed order.
  callFunction.mockImplementation(async (_name, input) =>
    "url" in (input as typeof page).data
      ? {}
      : { entity: {}, entities: [null], isNew: false },
  );
  await logic.replayQueuedSaveRequests();
  expect(await outbox.rows()).toMatchObject([
    { payload: { data: { text: "queued" } }, attemptCount: 1 },
  ]);
  expect(captureError).toHaveBeenCalledWith(
    expect.any(TypeError),
    expect.objectContaining({
      context: "page-interactions:save-outbox-replay",
    }),
  );
  await logic.cleanup();
});
