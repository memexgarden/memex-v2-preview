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
  function reply(id: string, result: unknown) {
    target.dispatchEvent(
      new CustomEvent(MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT, {
        detail: {
          type: MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
          response: { type: "RPC_RESPONSE", id, result },
        },
      }),
    );
  }
  return { bridge, messages, reply, target, requestAt, logger };
}

it("cancels the page and tag reads on cleanup and ignores late replies after restart", async () => {
  const { bridge, messages, reply, requestAt } = setup();
  const logic = new SavedPageLogic({
    bridge,
    initialInputs: { processingRequestId: crypto.randomUUID() },
  });
  onTestFinished(() => logic.cleanup());
  await logic.initialize();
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
  const replacement = requestAt(4);
  reply(page.id, {});
  reply(tags.id, []);
  expect(logic.state.loadPageState).toBe("running");
  expect(logic.state.tagsError).toBeNull();
  const contentId = crypto.randomUUID();
  reply(replacement.id, { contentId, tagIds: [] });
  await vi.waitFor(() => expect(logic.state.contentId).toBe(contentId));
  await logic.cleanup();
  expect(messages).toHaveLength(5);
});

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
  const { bridge, messages, reply, requestAt, target } = setup();
  const controller = new AbortController();
  const read = bridge.loadSavedPageTags(controller.signal);
  const { id } = requestAt(0);
  target.dispatchEvent(
    new CustomEvent(MOBILE_SAVED_PAGE_NATIVE_MESSAGE_EVENT, {
      detail: {
        type: MOBILE_SAVED_PAGE_RPC_RESPONSE_MESSAGE_TYPE,
        response: { type: "RPC_RESPONSE", id, error: "Tag read failed" },
      },
    }),
  );
  reply(id, []);
  controller.abort();
  await expect(read).rejects.toThrow("Tag read failed");
  expect(messages).toHaveLength(1);
});
