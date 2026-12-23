import { expect, it, vi } from "vitest";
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

it("keeps a successful edit when outbox deletion fails", async () => {
  const { logic, save, outbox, callFunction, captureError } = note();
  await expect(save("old")).rejects.toThrow("offline");
  const error = new Error("delete failed");
  vi.spyOn(outbox.storage, "deleteSaveRequest").mockRejectedValueOnce(error);
  callFunction.mockResolvedValue({});
  await save("new");
  expect(captureError).toHaveBeenCalledWith(error, expect.anything());
  await logic.replayQueuedSaveRequests();
  expect(callFunction).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("orders a live edit behind replay and keeps only the latest failed revision", async () => {
  const { logic, outbox, callFunction, annotationBackups, save } = note();
  await expect(save("old")).rejects.toThrow("offline");
  await expect(save("latest")).rejects.toThrow("offline");
  expect(await outbox.rows()).toMatchObject([
    { payload: { data: { text: "latest" } } },
  ]);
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
  expect(annotationBackups.removeDraft).toHaveBeenCalledWith(
    expect.objectContaining({ userId: "u", annotationId: CONTENT_ID }),
  );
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
  vi.spyOn(outbox.storage, "deleteSaveRequest").mockRejectedValue(error);
  vi.spyOn(outbox.storage, "markSaveRequestFailed").mockRejectedValue(error);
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
  vi.spyOn(outbox.storage, "enqueueSaveRequest").mockRejectedValueOnce(error);
  await expect(save("new")).rejects.toThrow(error.message);
  expect(callFunction).toHaveBeenCalledTimes(1);
  callFunction.mockResolvedValue({});
  await save("new");
  expect(await outbox.rows()).toEqual([]);
  await logic.cleanup();
});
