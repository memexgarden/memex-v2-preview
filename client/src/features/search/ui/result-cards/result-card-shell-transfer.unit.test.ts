// @vitest-environment happy-dom
import { MOBILE_SHARE_RESULT_EVENT_TYPE } from "@/features/mobile-share/ui/mobile-share-bridge";
import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import xPostFixture from "@/features/testing/fixtures/content-types/x-post-image.json";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { lazyResultCardTransfer } from "@/features/core/live/ui/lazy-ui-modules";
import type { ResultCardCopyActionContext } from "./logic-state";
import { mountResultCard, video } from "./test-result-card-shell";

const QUOTE_ID = "0a4a1c55-2f7e-4a43-9a53-8d0f7a1f3e04";
const post = (id: string, quoteId?: string) =>
  ({
    id,
    type: "twitter",
    external_id: xPostFixture.tweetId,
    url: xPostFixture.url,
    text: `Text of ${id}`,
    quote_tweet: quoteId,
    created_at: 0,
    updated_at: 0,
  }) as never;

const copyContext = (
  context: Partial<ResultCardCopyActionContext> = {},
): ResultCardCopyActionContext => ({
  services: { runtimeConfig: createAppRuntimeConfig() } as never,
  bgModules: undefined,
  globalLogic: undefined,
  contentEntitiesById: {},
  referencesByContentEntityId: {},
  tagEntitiesById: {},
  currentUserId: undefined,
  notesReferenceCacheKey: video.id,
  isObsidianHostedSurface: false,
  resultTemplateSettings: {
    youtube: { mode: "custom", template: "Title: {{title}}" },
  },
  resultTemplateContentType: "youtube",
  addContentEntitiesToCache: undefined,
  getCopyText: undefined,
  onCopy: undefined,
  ...context,
});
const clipboard = () => {
  const copied: string[] = [];
  return {
    copied,
    clipboardService: {
      copyText: async (text: string) => {
        copied.push(text);
      },
    } as never,
  };
};
const shiftClick = { shiftKey: true, stopPropagation: () => {} } as never;
const videoTitle = (video as { title: string }).title;

describe("copy of a card", () => {
  it("copies the custom template and shows feedback for 3 seconds", async () => {
    const { copied, clipboardService } = clipboard();
    const { logic, toasts } = await mountResultCard({ clipboardService });
    await lazyResultCardTransfer.load();
    vi.useFakeTimers();
    await logic.handleCopyAction(undefined, copyContext());
    expect(copied).toEqual([`Title: ${videoTitle}`]);
    expect(toasts).toHaveBeenCalledWith({
      title: "Copied to clipboard",
      type: "success",
    });
    expect(logic.state).toMatchObject({
      hasCopyFeedback: true,
      copyState: "success",
    });
    vi.advanceTimersByTime(2000);
    await logic.handleCopyAction(undefined, copyContext());
    vi.advanceTimersByTime(2999);
    expect(logic.state.hasCopyFeedback).toBe(true);
    vi.advanceTimersByTime(1);
    expect(logic.state.hasCopyFeedback).toBe(false);
    await logic.handleCopyAction(undefined, copyContext());
    await logic.cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("uses the copy action of the card without a template", async () => {
    const { logic, toasts } = await mountResultCard();
    const onCopy = vi.fn(async () => false);
    const context = copyContext({ resultTemplateSettings: {}, onCopy });
    await logic.handleCopyAction(undefined, context);
    expect(onCopy).toHaveBeenCalledOnce();
    onCopy.mockImplementation(async () => {
      await logic.cleanup();
      return true;
    });
    await logic.handleCopyAction(undefined, context);
    expect(toasts).not.toHaveBeenCalled();
  });

  it("reports a failed copy once in the state, the error system and a toast", async () => {
    const { logic, toasts, reportedErrors } = await mountResultCard();
    await logic.handleCopyAction(
      undefined,
      copyContext({
        resultTemplateSettings: {},
        onCopy: async () => {
          throw new Error("denied");
        },
      }),
    );
    expect(logic.state).toMatchObject({
      copyState: "error",
      copyError: "denied",
      hasCopyFeedback: false,
    });
    expect(reportedErrors).toMatchObject([{ context: "result-card:copy" }]);
    expect(toasts).toHaveBeenCalledExactlyOnceWith({
      title: "Could not copy result",
      type: "error",
    });
  });

  it("adds the notes with the shift key and stops when the card closes meanwhile", async () => {
    const { copied, clipboardService } = clipboard();
    const { logic } = await mountResultCard({ clipboardService });
    const loadNotesForContentId = vi.fn(async () => {});
    const note = {
      id: "note",
      type: "annotation",
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "My note" }] },
        ],
      },
    };
    const context = copyContext({
      resultTemplateSettings: {},
      getCopyText: async () => " Card text ",
      globalLogic: {
        loadNotesForContentId,
        state: {
          contentEntities: { note },
          referencesByContentEntityId: {
            [video.id]: { contentEntityIds: [{ id: "note" }], tagIds: [] },
          },
        },
        plugins: { tags: { state: { tagEntities: {} } } },
      } as never,
    });
    await logic.handleCopyAction(shiftClick, context);
    expect(loadNotesForContentId).toHaveBeenCalledWith(video.id);
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatch(/^Card text\n\n## Notes\n\n.*My note/s);
    loadNotesForContentId.mockImplementation(() => logic.cleanup());
    await logic.handleCopyAction(shiftClick, context);
    expect(copied).toHaveLength(1);
  });

  it("loads the stored entity and a missing quoted post, one request for two copies", async () => {
    const { copied, clipboardService } = clipboard();
    const entity = post("post", QUOTE_ID);
    const { logic } = await mountResultCard({ entity, clipboardService });
    const quotes = Promise.withResolvers<never[]>();
    const getNonPrivateContentEntitiesByIds = vi.fn(() => quotes.promise);
    const addContentEntitiesToCache = vi.fn();
    const stored = { ...(entity as object), text: "Stored text" };
    const context = copyContext({
      resultTemplateSettings: {
        twitter: { mode: "custom", template: "{{text}}" },
      },
      resultTemplateContentType: "twitter",
      addContentEntitiesToCache,
      bgModules: {
        search: { getNonPrivateContentEntitiesByIds },
        pageInteractions: { getContentEntities: async () => [stored] },
      } as never,
    });
    const copies = [
      logic.handleCopyAction(undefined, context),
      logic.handleCopyAction(undefined, context),
    ];
    await vi.waitFor(() =>
      expect(getNonPrivateContentEntitiesByIds).toHaveBeenCalled(),
    );
    quotes.resolve([post(QUOTE_ID)]);
    await Promise.all(copies);
    expect(getNonPrivateContentEntitiesByIds).toHaveBeenCalledExactlyOnceWith({
      ids: [QUOTE_ID],
    });
    expect(copied[0]).toContain("Stored text");
    expect(logic.state.loadedContentEntitiesById[QUOTE_ID]).toMatchObject({
      type: "twitter",
    });
    expect(addContentEntitiesToCache).toHaveBeenCalledWith([stored]);
    expect(addContentEntitiesToCache).toHaveBeenCalledWith([
      expect.objectContaining({ id: QUOTE_ID }),
    ]);
  });

  it("copies the known fields and tells the user when the stored entity does not load", async () => {
    const { copied, clipboardService } = clipboard();
    const { logic, toasts, reportedErrors } = await mountResultCard({
      clipboardService,
    });
    const emitDetached = vi.fn();
    await logic.handleCopyAction(
      undefined,
      copyContext({
        bgModules: {
          pageInteractions: {
            getContentEntities: async () => {
              throw new Error("offline");
            },
          },
          errorHandling: { events: { emitDetached } },
        } as never,
      }),
    );
    expect(copied).toEqual([`Title: ${videoTitle}`]);
    expect(emitDetached.mock.calls[0][0]).toMatchObject({
      options: { context: "result-card-copy-hydration-failed" },
    });
    expect(toasts.mock.calls[0][0]).toMatchObject({
      title: "Could not load all fields for the copy",
    });
    expect(reportedErrors).toEqual([]);
  });
});

describe("share of a card", () => {
  const share = async (
    result: { status: string; error?: string },
    inputs: Parameters<typeof mountResultCard>[0] = {},
  ) => {
    const card = await mountResultCard(inputs);
    const requestShareFlow = vi.fn(() => Effect.succeed(result));
    card.modules.shareFlow.mockResolvedValue({ requestShareFlow } as never);
    const emitDetached = vi.fn();
    vi.spyOn(console, "error").mockReturnValue(undefined);
    card.logic.openMobileActionSheet();
    card.logic.shareResult({
      shareUrl: "https://example.com/share",
      shareTitle: "Title",
      errorHandling: { events: { emitDetached } } as never,
    });
    expect(card.logic.state.isMobileActionSheetOpen).toBe(false);
    await vi.waitFor(() =>
      expect(card.logic.state.shareState).not.toBe("running"),
    );
    return { ...card, requestShareFlow, emitDetached };
  };

  it("releases a native share with no reply when the card closes", async () => {
    const { logic, modules, connectNativeApp, nativeMessages, toasts } =
      await mountResultCard();
    modules.shareFlow.mockRestore();
    connectNativeApp();
    vi.stubGlobal("__memexHostEnvironment", {
      presentation: "touch",
      deviceType: "phone",
      capabilities: {
        nativeShell: true,
        nativeOAuth: false,
        nativePurchases: false,
        nativeRestorePurchases: false,
        nativeShare: true,
        nativeBrowser: false,
      },
    });
    const target: EventTarget = window;
    const add = vi.spyOn(target, "addEventListener");
    const remove = vi.spyOn(target, "removeEventListener");
    const initial = logic.state.shareState;
    logic.shareResult({ shareUrl: xPostFixture.url });
    await vi.waitFor(() => expect(nativeMessages).toHaveLength(1));
    const listener = add.mock.calls.find(
      ([name]) => name === MOBILE_SHARE_RESULT_EVENT_TYPE,
    )?.[1];
    expect(listener).toBeDefined();
    expect(logic.state.shareState).toBe("running");
    await logic.cleanup();
    await vi.waitFor(() =>
      expect(remove).toHaveBeenCalledWith(
        MOBILE_SHARE_RESULT_EVENT_TYPE,
        listener,
      ),
    );
    await logic.initialize();
    expect(logic.state.shareState).toBe(initial);
    expect(toasts).not.toHaveBeenCalled();
  });

  it("opens the share sheet of the device", async () => {
    const { requestShareFlow, toasts } = await share({ status: "shared" });
    expect(requestShareFlow).toHaveBeenCalledWith({
      source: "mobile-search-result-menu",
      signal: expect.any(AbortSignal),
      title: "Title",
      url: "https://example.com/share",
    });
    expect(toasts).not.toHaveBeenCalled();
  });

  it("copies the link on a device without a share sheet", async () => {
    const { copied, clipboardService } = clipboard();
    const { toasts } = await share(
      { status: "unsupported" },
      { clipboardService },
    );
    expect(copied).toEqual(["https://example.com/share"]);
    expect(toasts.mock.calls[0][0].title).toBe("Link copied to clipboard");
  });

  it("reports a failed share", async () => {
    const { logic, emitDetached, toasts } = await share({
      status: "error",
      error: "no sheet",
    });
    expect(logic.state).toMatchObject({
      shareState: "error",
      shareError: "no sheet",
    });
    expect(emitDetached.mock.calls[0][0]).toMatchObject({
      options: { context: "result-card-share-failed" },
    });
    expect(toasts.mock.calls[0][0].title).toBe("Could not share link");
  });
});

describe("ChatGPT composer of a card", () => {
  const params = {
    title: "Title",
    transferInput: {
      userId: undefined,
      tagEntitiesById: {},
      contentEntitiesById: {},
      referencesByContentEntityId: {},
      resultTemplateSettings: {},
    },
  };
  const composer = (addReference: () => Promise<void>, isAvailable = true) => ({
    isAvailable: async () => isAvailable,
    addReference: vi.fn(addReference),
  });

  it("adds the card only when the composer is available", async () => {
    const unavailable = composer(async () => {}, false);
    const other = await mountResultCard({
      chatgptComposer: unavailable as never,
    });
    await other.logic.addToChatGpt(params);
    expect(unavailable.addReference).not.toHaveBeenCalled();
    const available = composer(async () => {});
    const { logic } = await mountResultCard({
      chatgptComposer: available as never,
    });
    await logic.addToChatGpt(params);
    expect(available.addReference).toHaveBeenCalledWith({
      id: video.id,
      title: "Title",
      metadata: expect.objectContaining({ title: videoTitle }),
    });
    expect(logic.state.addToChatGptState).toBe("success");
  });

  it("shows and reports a refused reference, also after the card closed", async () => {
    const showComposerError = vi.fn();
    const refusal = Promise.withResolvers<void>();
    const chatgptComposer = composer(() => refusal.promise);
    const { logic, reportedErrors } = await mountResultCard({
      chatgptComposer: chatgptComposer as never,
      showComposerError,
    });
    const adding = logic.addToChatGpt(params);
    await vi.waitFor(() =>
      expect(chatgptComposer.addReference).toHaveBeenCalled(),
    );
    await logic.cleanup();
    refusal.reject(new Error("full"));
    await adding;
    expect(showComposerError).toHaveBeenCalledWith("full");
    expect(reportedErrors).toMatchObject([
      { context: "result-card:add-to-chatgpt", error: { message: "full" } },
    ]);
  });

  it("adds nothing when the card closes and opens again during the load", async () => {
    const chatgptComposer = composer(async () => {});
    const { logic } = await mountResultCard({
      chatgptComposer: chatgptComposer as never,
    });
    const transfer = await lazyResultCardTransfer.load();
    const load = Promise.withResolvers<typeof transfer>();
    vi.spyOn(lazyResultCardTransfer, "load").mockReturnValueOnce(load.promise);
    const adding = logic.addToChatGpt(params);
    await logic.cleanup();
    await logic.initialize();
    load.resolve(transfer);
    await adding;
    expect(chatgptComposer.addReference).not.toHaveBeenCalled();
  });
});
