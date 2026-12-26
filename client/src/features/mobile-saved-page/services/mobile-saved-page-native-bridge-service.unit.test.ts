import { expect, it, onTestFinished, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT } from "@app/common/features/mobile-saved-page/utils/bridge-protocol";
import {
  MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE,
  MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
  parseMobileSavedPageWebMessage,
  MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE,
} from "@app/common/features/mobile-saved-page/types";
import { MobileSavedPageNativeBridgeService } from "./mobile-saved-page-native-bridge-service";
import { SavedPageLogic } from "../ui/saved-page-logic";

function setup() {
  const messages: ReturnType<typeof parseMobileSavedPageWebMessage>[] = [];
  function requestAt(index: number) {
    const message = messages[index];
    if (message?.type !== MOBILE_SAVED_PAGE_RPC_REQUEST_MESSAGE_TYPE)
      throw new Error(`Expected RPC request at ${index}`);
    return message.request;
  }
  const target = Object.assign(new EventTarget(), {
    ReactNativeWebView: {
      postMessage(raw: string) {
        messages.push(parseMobileSavedPageWebMessage(raw));
      },
    },
    setTimeout,
    clearTimeout,
  });
  const logger = new MemoryLoggerService();
  const bridge = new MobileSavedPageNativeBridgeService({
    window: target,
    logger,
  });
  function respond(
    id: string,
    outcome: { result: unknown } | { error: string },
  ) {
    target.dispatchEvent(
      new CustomEvent(MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT, {
        detail: {
          type: MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
          response: { type: "RPC_RESPONSE", id, ...outcome },
        },
      }),
    );
  }
  const reply = (id: string, result: unknown) => respond(id, { result });
  const fail = (id: string, error: string) => respond(id, { error });
  return { bridge, messages, reply, fail, target, requestAt, logger };
}

it("cancels the page and tag reads on cleanup and ignores late replies after restart", async () => {
  const { bridge, messages, reply, requestAt } = setup();
  const logic = new SavedPageLogic({
    bridge,
    initialInputs: { processingRequestId: crypto.randomUUID() },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const draft = crypto.randomUUID();
  logic.setNote(draft);
  const load = logic.loadTags();
  await vi.waitFor(() => expect(messages).toHaveLength(2));
  const page = requestAt(0);
  const tags = requestAt(1);
  expect(tags.args).toEqual([]);
  await logic.cleanup();
  await load;
  expect(messages.slice(2)).toEqual(
    expect.arrayContaining(
      [page, tags].map((request) => ({
        type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE,
        id: request.id,
      })),
    ),
  );
  await logic.initialize();
  expect(logic.state.note).toBe(draft);
  const replacement = requestAt(4);
  reply(page.id, {});
  reply(tags.id, []);
  expect(logic.state.loadPageState).toBe("running");
  expect(logic.state.tagsError).toBeNull();
  const contentId = crypto.randomUUID();
  logic.receiveInputs({ processingRequestId: crypto.randomUUID() });
  expect(logic.state.note).toBe("");
  reply(replacement.id, { contentId: crypto.randomUUID(), tagIds: [] });
  reply(requestAt(6).id, { contentId, tagIds: [] });
  await vi.waitFor(() => expect(logic.state.contentId).toBe(contentId));
  await logic.cleanup();
  expect(messages).toHaveLength(7);
});

async function loadedPage() {
  const rpc = setup();
  const logic = new SavedPageLogic({
    bridge: rpc.bridge,
    initialInputs: { processingRequestId: crypto.randomUUID() },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const contentId = crypto.randomUUID();
  const tagId = crypto.randomUUID();
  rpc.reply(rpc.requestAt(0).id, { contentId, tagIds: [tagId] });
  await vi.waitFor(() => expect(logic.state.contentId).toBe(contentId));
  return { ...rpc, logic, contentId, tagId };
}

it.each(["sequential", "overlapping"])(
  "restarts a tag read without resetting the picker (%s)",
  async (timing) => {
    const { logic, tagId, reply, requestAt, messages } = await loadedPage();
    logic.openTags();
    logic.setSearch("Read");
    const closing = logic.cleanup();
    if (timing === "sequential") await closing;
    await Promise.all([closing, logic.initialize()]);
    expect(logic.state.loadTagsState).toBe("running");
    reply(requestAt(1).id, []);
    reply(requestAt(3).id, [{ id: tagId, name: "Reading" }]);
    await vi.waitFor(() => expect(logic.state.loadTagsState).toBe("success"));
    expect(logic.state.search).toBe("Read");
    expect(logic.state.selectedTagIds).toEqual([tagId]);
    expect(logic.filteredTags(logic.state)).toMatchObject([{ id: tagId }]);
    await logic.cleanup();
    await logic.initialize();
    expect(messages).toHaveLength(4);
  },
);

it("keeps the tag retry when a different page starts loading", async () => {
  const { logic, fail, reply, requestAt } = await loadedPage();
  logic.openTags();
  fail(requestAt(1).id, "Tags unavailable");
  await vi.waitFor(() => expect(logic.state.loadTagsState).toBe("error"));
  reply(requestAt(2).id, undefined);
  const next = logic.loadPage(crypto.randomUUID());
  reply(requestAt(3).id, { contentId: crypto.randomUUID(), tagIds: [] });
  await next;
  expect(logic.state.tagsError).toBe("Tags unavailable");
  const retry = logic.retryTags();
  reply(requestAt(4).id, [{ id: crypto.randomUUID(), name: "Reading" }]);
  await retry;
  expect(logic.state.tagsError).toBeNull();
  expect(logic.state.tags).toMatchObject([{ name: "Reading" }]);
});

it("remembers the saved tags after restart without closing the new view", async () => {
  const { logic, contentId, tagId, reply, requestAt } = await loadedPage();
  logic.openTags();
  reply(requestAt(1).id, []);
  await vi.waitFor(() => expect(logic.state.loadTagsState).toBe("success"));
  logic.toggleTag(tagId);
  const save = logic.saveTags();
  const write = requestAt(2);
  expect(write.args).toEqual([
    { contentId, addedTagIds: [], removedTagIds: [tagId] },
  ]);
  await logic.cleanup();
  await logic.initialize();
  reply(write.id, undefined);
  await save;
  expect(logic.state.view).toBe("tags");
  expect(logic.state.saveTagsState).toBe("pristine");
  await logic.back();
  logic.openTags();
  reply(requestAt(3).id, []);
  expect(logic.state.selectedTagIds).toEqual([]);
  logic.toggleTag(tagId);
  const reselect = logic.saveTags();
  expect(requestAt(4).args).toEqual([
    { contentId, addedTagIds: [tagId], removedTagIds: [] },
  ]);
  reply(requestAt(4).id, undefined);
  await reselect;
  expect(logic.state.savedTagIds).toEqual([tagId]);
});

it("keeps the tag picker busy across restarts until native acknowledges the removal", async () => {
  const { logic, tagId, reply, requestAt, messages } = await loadedPage();
  logic.openTags();
  reply(requestAt(1).id, []);
  await vi.waitFor(() => expect(logic.state.loadTagsState).toBe("success"));
  logic.toggleTag(tagId);
  const save = logic.saveTags();
  await logic.cleanup();
  await logic.initialize();
  expect(logic.state.saveTagsState).toBe("running");
  await logic.back();
  expect(logic.state.view).toBe("tags");
  logic.openTags();
  logic.toggleTag(tagId);
  await logic.saveCurrentView();
  expect(messages).toHaveLength(3);
  expect(logic.state.selectedTagIds).toEqual([]);
  await logic.cleanup();
  reply(requestAt(2).id, undefined);
  await save;
  await logic.initialize();
  expect(logic.state.saveTagsState).toBe("pristine");
  expect(logic.state.savedTagIds).toEqual([]);
  expect(logic.state.selectedTagIds).toEqual([]);
  expect(messages).toHaveLength(3);
});

it.each(["closed", "restarted"])(
  "remembers a note saved while %s and preserves later typing",
  async (phase) => {
    const { logic, reply, requestAt, messages } = await loadedPage();
    const note = crypto.randomUUID();
    logic.setNote(note);
    const save = logic.saveNote();
    const write = requestAt(1);
    const [input] = write.args;
    if (!input || typeof input !== "object" || !("annotationId" in input)) {
      throw new Error("Expected the submitted annotation ID");
    }
    const annotation = {
      type: "annotation",
      text: note,
      id: input.annotationId,
    };
    await logic.cleanup();
    if (phase !== "closed") {
      await logic.initialize();
      expect(logic.state.saveNoteState).toBe("running");
      logic.setNote(note + "!");
      await logic.saveCurrentView();
      expect(messages).toHaveLength(2);
    }
    reply(write.id, annotation);
    await save;
    if (phase === "closed") await logic.initialize();
    expect(logic.state.annotation).toEqual(annotation);
    expect(logic.state.savedNote).toBe(note);
    if (phase !== "closed") {
      expect(logic.state.note).toBe(note + "!");
      expect(logic.hasNoteChanges(logic.state)).toBe(true);
      logic.setNote(note);
    }
    expect(messages).toHaveLength(2);
    expect(logic.state.saveNoteState).toBe("pristine");
    expect(logic.hasNoteChanges(logic.state)).toBe(false);
  },
);

it("keeps typing during initial load and clears only the previous page's edits on replacement", async () => {
  const { bridge, reply, requestAt } = setup();
  const logic = new SavedPageLogic({
    bridge,
    initialInputs: { processingRequestId: null },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const draft = crypto.randomUUID();
  logic.setNote(draft);
  logic.receiveInputs({ processingRequestId: crypto.randomUUID() });
  reply(requestAt(0).id, {
    contentId: crypto.randomUUID(),
    tagIds: [crypto.randomUUID()],
  });
  await vi.waitFor(() => expect(logic.state.loadPageState).toBe("success"));
  expect(logic.state.note).toBe(draft);
  logic.toggleTag(crypto.randomUUID());

  logic.receiveInputs({ processingRequestId: crypto.randomUUID() });
  expect(logic.state.note).toBe("");
  expect(logic.state.savedTagIds).toEqual([]);
  expect(logic.state.selectedTagIds).toEqual([]);
  expect(logic.hasNoteChanges(logic.state)).toBe(false);
  const nextTag = crypto.randomUUID();
  logic.setNote(draft + "!");
  reply(requestAt(1).id, { contentId: crypto.randomUUID(), tagIds: [nextTag] });
  await vi.waitFor(() => expect(logic.state.loadPageState).toBe("success"));
  expect(logic.state.note).toBe(draft + "!");
  expect(logic.state.selectedTagIds).toEqual([nextTag]);
});

it("does not publish a late save on a replacement page", async () => {
  const { logic, tagId, reply, requestAt } = await loadedPage();
  logic.toggleTag(tagId);
  const save = logic.saveTags();
  await logic.cleanup();
  await logic.initialize();
  const otherTag = crypto.randomUUID();
  const otherPage = logic.loadPage(crypto.randomUUID());
  reply(requestAt(2).id, {
    contentId: crypto.randomUUID(),
    tagIds: [otherTag],
  });
  await otherPage;
  reply(requestAt(1).id, undefined);
  await save;
  expect(logic.state.savedTagIds).toEqual([otherTag]);
});

it.each(["unchanged", "edited", "hidden"])(
  "shows a failed note save only for its original draft after restart (%s)",
  async (draft) => {
    const { logic, fail, reply, requestAt } = await loadedPage();
    logic.setNote(crypto.randomUUID());
    const save = logic.saveNote();
    const write = requestAt(1);
    expect(write.methodName).toBe("savePageNote");
    await logic.cleanup();
    if (draft !== "hidden") await logic.initialize();
    if (draft === "edited") logic.setNote(crypto.randomUUID());
    const note = logic.state.note;
    fail(write.id, "Note save failed");
    await save;
    const report = requestAt(2);
    expect(report.methodName).toBe("reportError");
    expect(report.args).toEqual([
      "Note save failed",
      "mobile-saved-page:note-save",
    ]);
    reply(report.id, undefined);
    if (draft === "hidden") await logic.initialize();
    expect(logic.state.note).toBe(note);
    expect(logic.state.saveNoteState).toBe("pristine");
    expect(logic.state.saveNoteError).toBe(
      draft === "edited" ? null : "Note save failed",
    );
    logic.setNote(crypto.randomUUID());
    await logic.cleanup();
    await logic.initialize();
    expect(logic.state.saveNoteError).toBeNull();
  },
);

it.each(["same", "replacement", "hidden"])(
  "shows a failed tag save only on its original page after restart (%s)",
  async (page) => {
    const { logic, tagId, fail, reply, requestAt } = await loadedPage();
    logic.openTags();
    reply(requestAt(1).id, []);
    await vi.waitFor(() => expect(logic.state.loadTagsState).toBe("success"));
    logic.toggleTag(tagId);
    const save = logic.saveTags();
    await logic.cleanup();
    if (page !== "hidden") await logic.initialize();
    if (page === "replacement") {
      const load = logic.loadPage(crypto.randomUUID());
      reply(requestAt(3).id, { contentId: crypto.randomUUID(), tagIds: [] });
      await load;
    }
    fail(requestAt(2).id, "Tag save failed");
    await save;
    reply(requestAt(page === "replacement" ? 4 : 3).id, undefined);
    if (page === "hidden") await logic.initialize();
    expect(logic.state.saveTagsError).toBe(
      page === "replacement" ? null : "Tag save failed",
    );
    if (page === "replacement") return;
    const retry = logic.retryTags();
    expect(logic.state.saveTagsError).toBeNull();
    expect(requestAt(4).args).toEqual(requestAt(2).args);
    await logic.cleanup();
    if (page !== "hidden") {
      await logic.initialize();
      expect(logic.state.saveTagsError).toBeNull();
    }
    reply(requestAt(4).id, undefined);
    await retry;
    if (page === "hidden") await logic.initialize();
    expect(logic.state.saveTagsError).toBeNull();
    expect(logic.state.savedTagIds).toEqual([]);
  },
);

it.each(["closed", "restarted"])(
  "clears the error of a failed note when its retry is saved while %s",
  async (phase) => {
    const { logic, fail, reply, requestAt } = await loadedPage();
    logic.setNote(crypto.randomUUID());
    const failed = logic.saveNote();
    fail(requestAt(1).id, "Note save failed");
    await failed;
    expect(logic.state.saveNoteError).toBe("Note save failed");

    const retry = logic.saveNote();
    await logic.cleanup();
    if (phase === "restarted") {
      await logic.initialize();
      expect(logic.state.saveNoteState).toBe("running");
      expect(logic.state.saveNoteError).toBeNull();
    }
    reply(requestAt(3).id, { type: "annotation", id: crypto.randomUUID() });
    await retry;
    if (phase === "closed") await logic.initialize();
    expect(logic.state.saveNoteState).toBe("pristine");
    expect(logic.state.saveNoteError).toBeNull();
    expect(logic.hasNoteChanges(logic.state)).toBe(false);
  },
);

it("keeps request IDs distinct across bridges created in the same tick", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { bridge, reply, target, requestAt, logger } = setup();
  const next = new MobileSavedPageNativeBridgeService({
    window: target,
    logger,
  });
  const first = bridge.loadSavedPageTags();
  const second = next.loadSavedPageTags();
  const a = requestAt(0);
  const b = requestAt(1);
  reply(a.id, []);
  reply(b.id, []);
  await Promise.all([first, second]);
  expect(a.id).not.toBe(b.id);
});

it("cancels timed out reads but leaves submitted writes alone", async () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const { bridge, messages, requestAt } = setup();
  const read = expect(bridge.loadSavedPageTags()).rejects.toThrow(
    "did not answer",
  );
  const write = expect(
    bridge.savePageTags({
      contentId: crypto.randomUUID(),
      addedTagIds: [],
      removedTagIds: [],
    }),
  ).rejects.toThrow("did not answer");
  await vi.runAllTimersAsync();
  await Promise.all([read, write]);
  expect(messages.slice(2)).toEqual([
    { type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE, id: requestAt(0).id },
  ]);
});

it("cancels the previous processing request and keeps a concurrent tag read", async () => {
  const { bridge, messages, requestAt, reply } = setup();
  const logic = new SavedPageLogic({
    bridge,
    initialInputs: { processingRequestId: crypto.randomUUID() },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
  const load = logic.loadTags();
  await vi.waitFor(() => expect(messages).toHaveLength(2));
  logic.receiveInputs({ processingRequestId: crypto.randomUUID() });
  expect(messages[2]).toEqual({
    type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE,
    id: requestAt(0).id,
  });
  reply(requestAt(1).id, []);
  await load;
  expect(logic.state.loadTagsState).toBe("success");
  const contentId = crypto.randomUUID();
  reply(requestAt(3).id, { contentId, tagIds: [] });
  await vi.waitFor(() => expect(logic.state.contentId).toBe(contentId));
  await logic.cleanup();
  expect(messages).toHaveLength(4);
});

it("releases the read listener on reply before a later abort", async () => {
  const { bridge, messages, reply, requestAt } = setup();
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  const read = bridge.loadSavedPageTags(controller.signal);
  const tags: unknown[] = [];
  reply(requestAt(0).id, tags);
  controller.abort();
  await expect(read).resolves.toBe(tags);
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  expect(messages).toHaveLength(1);
});

it("preserves the abort reason and skips requests already cancelled", async () => {
  const { bridge, messages, reply, requestAt } = setup();
  const controller = new AbortController();
  const read = bridge.loadSavedPageTags(controller.signal);
  const { id } = requestAt(0);
  controller.abort();
  reply(id, []);
  await expect(read).rejects.toBe(controller.signal.reason);
  await expect(bridge.loadSavedPageTags(controller.signal)).rejects.toBe(
    controller.signal.reason,
  );
  expect(messages.slice(1)).toEqual([
    { type: MOBILE_SAVED_PAGE_RPC_CANCEL_MESSAGE_TYPE, id },
  ]);
});

it("releases the read listener when posting fails", async () => {
  const { bridge, target, messages } = setup();
  const controller = new AbortController();
  const remove = vi.spyOn(controller.signal, "removeEventListener");
  const error = new Error("WebView closed");
  vi.spyOn(target.ReactNativeWebView, "postMessage").mockImplementationOnce(
    () => {
      throw error;
    },
  );
  await expect(bridge.loadSavedPageTags(controller.signal)).rejects.toBe(error);
  expect(remove).toHaveBeenCalledWith("abort", expect.any(Function));
  controller.abort();
  expect(messages).toHaveLength(0);
});

it("logs a cancellation that the closed WebView cannot take", async () => {
  const { bridge, target, logger } = setup();
  const controller = new AbortController();
  const read = bridge.loadSavedPageTags(controller.signal);
  const error = new Error("WebView closed");
  vi.spyOn(target.ReactNativeWebView, "postMessage").mockImplementationOnce(
    () => {
      throw error;
    },
  );
  controller.abort();
  await expect(read).rejects.toBe(controller.signal.reason);
  expect(logger.entries).toEqual([
    {
      level: "warn",
      message: "Could not cancel the saved page read",
      fields: { error },
    },
  ]);
});

it("rejects a native error and ignores a later reply for the same read", async () => {
  const { bridge, messages, reply, requestAt, fail } = setup();
  const controller = new AbortController();
  const read = bridge.loadSavedPageTags(controller.signal);
  const { id } = requestAt(0);
  fail(id, "Tag read failed");
  reply(id, []);
  controller.abort();
  await expect(read).rejects.toThrow("Tag read failed");
  expect(messages).toHaveLength(1);
});
