// @vitest-environment jsdom
import { Effect } from "effect";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AnnotationEntity,
  ContentEntity,
  DrawingSelectorEntity,
} from "@app/common/features/page-interactions/types";
import { setupLogicTest } from "@/features/core/tests/full-application";
import {
  createHighlightAnchoringFixture,
  createTestSelector as selector,
  type Dependencies,
  OTHER_PAGE,
  PAGE,
} from "./test-highlight-anchoring";

async function setup(
  params?: Parameters<typeof createHighlightAnchoringFixture>[0],
) {
  const { createLogic, ...fixture } = createHighlightAnchoringFixture(params);
  const { logic } = await setupLogicTest({}, createLogic);
  return { logic, ...fixture };
}

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("retries for text that appears later", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("anchors again only after the page changes, until each highlight is placed", async () => {
    const { logic, annotations, browser } = await setup({
      entities: [selector("one"), selector("two")],
    });
    annotations.anchorable.add("one");

    await logic.rerenderHighlightsForCurrentState();
    expect(annotations.renderCalls).toEqual([["one", "two"]]);
    expect(browser.observerCount).toBe(1);

    await vi.advanceTimersByTimeAsync(199);
    expect(annotations.renderCalls).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(annotations.renderCalls.slice(1)).toEqual([["two"]]);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(annotations.renderCalls).toHaveLength(2);

    annotations.anchorable.add("two");
    browser.changePage();
    await vi.advanceTimersByTimeAsync(200);
    expect(annotations.renderCalls.slice(2)).toEqual([["two"]]);
    expect(logic.state.renderedHighlights.size).toBe(2);
    expect(browser.observerCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("slows down after 7 seconds and stops after 15 seconds", async () => {
    const { logic, annotations, browser } = await setup({
      entities: [selector("one")],
    });
    await logic.rerenderHighlightsForCurrentState();
    const changePageDuring = async (durationMs: number) => {
      const before = annotations.renderCalls.length;
      for (let elapsed = 0; elapsed < durationMs; elapsed += 100) {
        browser.changePage();
        await vi.advanceTimersByTimeAsync(100);
      }
      return annotations.renderCalls.length - before;
    };

    expect(await changePageDuring(7_000)).toBe(35);
    expect(await changePageDuring(8_000)).toBe(8);
    expect(browser.observerCount).toBe(0);
    expect(await changePageDuring(5_000)).toBe(0);
  });

  it("stops when the highlights are cleared and when the plugin closes", async () => {
    const { logic, annotations, browser } = await setup({
      entities: [selector("one")],
    });
    await logic.rerenderHighlightsForCurrentState();
    logic.clearRenderedHighlights();
    expect(browser.observerCount).toBe(0);
    expect(vi.getTimerCount()).toBe(0);

    await logic.rerenderHighlightsForCurrentState();
    expect(browser.observerCount).toBe(1);
    await logic.cleanup();
    expect(browser.observerCount).toBe(0);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(annotations.renderCalls).toHaveLength(2);
  });

  it("does not retry selectors that the page never shows as highlights", async () => {
    const { logic, browser } = await setup({
      entities: [selector("one", { selector_type: "youtube_timestamp" })],
    });
    await logic.rerenderHighlightsForCurrentState();
    expect(browser.observerCount).toBe(0);
  });

  it("does not retry in a viewer", async () => {
    const { logic, browser } = await setup({
      entities: [selector("one")],
      viewerIntegration: true,
    });
    await logic.rerenderHighlightsForCurrentState();
    expect(browser.observerCount).toBe(0);
  });

  it("reports a failed retry and tries again", async () => {
    const { logic, annotations, browser, events, reports } = await setup({
      entities: [selector("one")],
    });
    await logic.rerenderHighlightsForCurrentState();
    const error = new Error("anchoring failed");
    annotations.renderError = error;
    await vi.advanceTimersByTimeAsync(200);

    expect(reports).toEqual([
      expect.objectContaining({ type: "captureError", error }),
    ]);
    expect(events).toEqual([
      {
        type: "showError",
        errorCategory: "yellow",
        message: "Failed to display highlights.",
      },
    ]);

    annotations.renderError = null;
    annotations.anchorable.add("one");
    browser.changePage();
    await vi.advanceTimersByTimeAsync(200);
    expect(logic.state.renderedHighlights.has("one")).toBe(true);
  });
});

describe("selectors to render", () => {
  it("shows only the notes of the user in that mode", async () => {
    const note = {
      id: "note-1",
      type: "annotation",
      user_id: "me",
      created_at: 1,
      updated_at: 1,
      reference_content_ids: ["linked"],
    } as unknown as AnnotationEntity;
    const { annotations, incoming } = await setup({
      entities: [
        selector("mine"),
        selector("linked", { user_id: "other" }),
        selector("foreign", { user_id: "other" }),
        selector("chunk", { selector_type: "text_chunk" }),
        note,
      ],
    });

    incoming.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: true,
    });
    await vi.waitFor(() => expect(annotations.renderCalls).toHaveLength(1));
    incoming.emitDetached({
      type: "annotationVisibilityModeChanged",
      showOnlyMyNotes: false,
    });
    await vi.waitFor(() => expect(annotations.renderCalls).toHaveLength(2));

    expect(annotations.renderCalls[0]).toEqual(["mine", "linked"]);
    expect(new Set(annotations.renderCalls.flat())).toEqual(
      new Set(["mine", "linked", "foreign"]),
    );
  });

  it("renders the selectors of the open document in a viewer, exact PDF regions first", async () => {
    const { logic, annotations } = await setup({
      entities: [
        OTHER_PAGE,
        selector("text"),
        selector("other", {
          target_id: OTHER_PAGE.id,
          external_id: OTHER_PAGE.external_id,
        }),
        selector("region", {
          position: { selectors: [{ type: "TextRegionSelector" }] },
        }),
      ],
      viewerIntegration: true,
    });

    await logic.rerenderHighlightsForCurrentState();

    expect(annotations.renderCalls).toEqual([["region", "text"]]);
  });
});

describe("selecting a highlight", () => {
  it("moves the focus and removes the previous search result chunk", async () => {
    const { logic, annotations } = await setup({
      entities: [
        selector("note"),
        selector("chunk-1", { selector_type: "text_chunk" }),
        selector("chunk-2", { selector_type: "text_chunk" }),
      ],
    });
    for (const id of ["note", "chunk-1", "chunk-2"]) {
      annotations.anchorable.add(id);
      await logic.anchorAndScrollToSelector(id);
    }

    expect([...logic.state.renderedHighlights.keys()]).toEqual([
      "note",
      "chunk-2",
    ]);
    expect(annotations.focused.get("note")).toBe(false);
    expect(annotations.focused.get("chunk-2")).toBe(true);
    expect(logic.selectHighlight("missing")).toBeNull();
    expect(logic.selectHighlight("note")).toBeInstanceOf(Range);
    expect(annotations.focused.get("chunk-2")).toBe(false);
  });
});

describe("the handlers of a rendered highlight", () => {
  const drawing = selector("drawing", { selector_type: "drawing" });

  it("reports a click, and lets only a drawing move", async () => {
    const { logic, annotations, events } = await setup({
      entities: [selector("note"), drawing],
      viewerIntegration: true,
    });
    await logic.rerenderHighlightsForCurrentState();
    const note = annotations.inputs.get("note")!;
    note.onPostClick?.();
    annotations.inputs
      .get("drawing")!
      .onDrawingDragStart?.(drawing as DrawingSelectorEntity);

    expect(events).toEqual([
      { type: "highlightClicked", contentId: "note" },
      { type: "drawingSelectorDragStarted", contentId: "drawing" },
    ]);
    expect(note.colorValue).toEqual(expect.any(String));
    expect(note.onDrawingDragStart).toBeUndefined();
    expect(note.onDrawingMove).toBeUndefined();
  });

  async function moveDrawing(params: {
    closeDuringSave?: boolean;
    error?: Error;
  }) {
    const updated: ContentEntity[] = [];
    let fields: readonly string[] | undefined;
    let finishSave: () => void = () => undefined;
    const result = await setup({
      entities: [drawing],
      viewerIntegration: true,
      overrides: {
        updateContentEntity: (entity) => void updated.push(entity),
        pageInteractions: {
          getContentEntities: async () => [],
          openPageAndScrollToSelector: async () => undefined as never,
          updateSelector: (input) =>
            new Promise<never>((resolve, reject) => {
              fields = input.changedFields;
              finishSave = () =>
                params.error
                  ? reject(params.error)
                  : resolve(undefined as never);
            }),
        },
      },
    });
    await result.logic.rerenderHighlightsForCurrentState();
    const moving = Promise.resolve(
      result.annotations.inputs
        .get("drawing")!
        .onDrawingMove?.(drawing as DrawingSelectorEntity),
    ).then(
      () => "saved",
      (error: unknown) => error,
    );
    if (params.closeDuringSave) await result.logic.cleanup();
    finishSave();
    return { ...result, outcome: await moving, updated, fields };
  }

  it("keeps a moved drawing after the save, but not after the plugin closes", async () => {
    const saved = await moveDrawing({});
    expect(saved.outcome).toBe("saved");
    expect(saved.updated).toEqual([drawing]);
    expect(saved.fields).toEqual(["drawing", "position"]);

    const closed = await moveDrawing({ closeDuringSave: true });
    expect(closed.outcome).toBe("saved");
    expect(closed.updated).toEqual([]);
  });

  it("shows a failed drawing save, also after the plugin closes", async () => {
    const error = new Error("offline");
    for (const closeDuringSave of [false, true]) {
      const failed = await moveDrawing({ closeDuringSave, error });
      expect(failed.outcome).toBe(error);
      expect(failed.updated).toEqual([]);
      expect(failed.logger.entries).toHaveLength(1);
      expect(failed.reports).toEqual([
        {
          type: "captureError",
          error,
          options: { context: "annotations:move-drawing", errorClass: "red" },
        },
      ]);
      expect(failed.events).toEqual([
        {
          type: "showError",
          errorCategory: "red",
          message: "Failed to move drawing. Please try again.",
        },
      ]);
    }
  });
});

describe("a new highlight", () => {
  function selectText(text: string): Range {
    const paragraph = document.createElement("p");
    paragraph.textContent = text;
    document.body.append(paragraph);
    const range = document.createRange();
    range.selectNodeContents(paragraph);
    return range;
  }

  it("is created for the current page and user, and then drawn", async () => {
    const { logic, annotations } = await setup();
    annotations.anchorable.add("new");
    const content = { type: "doc" };

    const created = await logic.addHighlight(
      selectText("quote"),
      true,
      3,
      content,
    );

    expect(created).toMatchObject({
      target_id: PAGE.id,
      external_id: PAGE.external_id,
      user_id: "me",
      color: 3,
      quote: "quote",
      content,
    });
    expect(logic.state.renderedHighlights.has("new")).toBe(true);

    await logic.addHighlight(selectText("other"), false);
    expect(annotations.renderCalls).toHaveLength(1);
    expect(await logic.addHighlight(selectText(""))).toBeNull();
    expect(annotations.renderCalls).toHaveLength(1);
  });

  it("needs a current page with an external id and a user", async () => {
    const state = {
      contentEntities: { [PAGE.id]: PAGE },
      currentContentEntity: PAGE.id,
      publicUserProfilesById: {},
      referencesByContentEntityId: {},
      settings: {},
      user: { id: "me" } as never,
    };
    const add = async (change: Partial<typeof state>) => {
      const { logic } = await setup({
        overrides: { getGlobalState: () => ({ ...state, ...change }) },
      });
      return logic.addHighlight(selectText("quote"));
    };

    await expect(add({ contentEntities: {} })).rejects.toThrow(
      "No current content found",
    );
    await expect(
      add({ contentEntities: { [PAGE.id]: { ...PAGE, external_id: "" } } }),
    ).rejects.toThrow("No external ID found");
    await expect(add({ user: null as never })).rejects.toThrow(
      "No user ID found",
    );
  });
});

describe("a selector on another page", () => {
  const otherText = selector("other-text", {
    target_id: OTHER_PAGE.id,
    external_id: OTHER_PAGE.external_id,
    quote: "a quote",
    prefix: "before",
    suffix: "after & more",
  });
  const otherImage = selector("other-image", {
    target_id: OTHER_PAGE.id,
    external_id: OTHER_PAGE.external_id,
    selector_type: "image",
  });
  const FRAGMENT_URL =
    "https://example.com/other#part:~:text=before-,a%20quote,-after%20%26%20more";

  it("asks the background to open the page in the extension", async () => {
    const opened: unknown[] = [];
    const error = new Error("tab failed");
    const { logic, logger, browser } = await setup({
      entities: [OTHER_PAGE, otherText],
      overrides: {
        pageInteractions: {
          updateSelector: async () => undefined as never,
          getContentEntities: async () => [],
          openPageAndScrollToSelector: async (params) => {
            opened.push(params);
            throw error;
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);

    expect(opened).toEqual([
      { contentId: OTHER_PAGE.id, selectorId: otherText.id },
    ]);
    expect(logger.entries).toEqual([
      expect.objectContaining({
        level: "error",
        message: "Failed to open page and scroll to selector",
      }),
    ]);
    expect(browser.openedUrls).toEqual([]);
  });

  it("does nothing when the extension context is not valid", async () => {
    const opened: unknown[] = [];
    const { logic } = await setup({
      entities: [OTHER_PAGE, otherText],
      overrides: {
        isExtensionContextInvalid: () => true,
        pageInteractions: {
          updateSelector: async () => undefined as never,
          getContentEntities: async () => [],
          openPageAndScrollToSelector: async (params) => {
            opened.push(params);
            return undefined as never;
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);

    expect(opened).toEqual([]);
  });

  it("sends the command to the extension from the web app", async () => {
    const commands: unknown[] = [];
    const { logic, browser, reports } = await setup({
      entities: [OTHER_PAGE, otherText],
      isWebApp: true,
      overrides: {
        webExtension: {
          isCommandBridgeReady: () => true,
          sendCommandBridgeMessage: (command) =>
            Effect.sync(() => {
              commands.push(command);
              return { status: "success" } as never;
            }),
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);

    expect(commands).toEqual([
      {
        type: "OPEN_PAGE_AND_SCROLL_TO_SELECTOR",
        contentId: OTHER_PAGE.id,
        selectorId: otherText.id,
      },
    ]);
    expect(reports).toEqual([]);
    expect(browser.openedUrls).toEqual([]);
  });

  it("opens a text fragment when the extension fails, and reports the error", async () => {
    const { logic, browser, events, reports } = await setup({
      entities: [OTHER_PAGE, otherText, otherImage],
      isWebApp: true,
      overrides: {
        webExtension: {
          isCommandBridgeReady: () => true,
          sendCommandBridgeMessage: () =>
            Effect.succeed({ status: "error", message: "No tab" } as never),
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);
    await vi.waitFor(() => expect(browser.openedUrls).toEqual([FRAGMENT_URL]));
    expect(reports).toEqual([
      expect.objectContaining({
        error: new Error("No tab"),
        options: {
          context: "annotations:open-page-and-scroll-to-selector",
          errorClass: "yellow",
        },
      }),
    ]);
    expect(events).toEqual([]);

    await logic.anchorAndScrollToSelector(otherImage.id);
    await vi.waitFor(() =>
      expect(events).toEqual([
        {
          type: "showError",
          errorCategory: "red",
          message: "Could not open the page of the highlight.",
        },
      ]),
    );
    expect(reports).toHaveLength(2);
    expect(reports[1]).toMatchObject({ error: new Error("No tab") });
    expect(browser.openedUrls).toHaveLength(1);
  });

  it("opens a text fragment without the extension and loads a page that is not cached", async () => {
    const requests: unknown[] = [];
    const { logic, browser } = await setup({
      entities: [otherText, otherImage],
      isWebApp: true,
      overrides: {
        webExtension: {
          isCommandBridgeReady: () => false,
          sendCommandBridgeMessage: () => {
            throw new Error("The bridge is not ready");
          },
        },
        pageInteractions: {
          updateSelector: async () => undefined as never,
          openPageAndScrollToSelector: async () => undefined as never,
          getContentEntities: async (params) => {
            requests.push(params);
            return [{ ...OTHER_PAGE, url: "https://example.com/plain" }];
          },
        },
      },
    });

    await logic.anchorAndScrollToSelector(otherText.id);
    await logic.anchorAndScrollToSelector(otherImage.id);

    expect(requests).toEqual([{ contentIds: [OTHER_PAGE.id] }]);
    expect(browser.openedUrls).toEqual([
      "https://example.com/plain#:~:text=before-,a%20quote,-after%20%26%20more",
    ]);
  });

  it("does not report or open a tab after the plugin closes", async () => {
    let failRequest: (error: Error) => void = () => undefined;
    let commandSignal: AbortSignal | undefined;
    const request = () =>
      new Promise<never>((_resolve, reject) => {
        failRequest = reject;
      });
    const overrides: Partial<Dependencies> = {
      webExtension: {
        isCommandBridgeReady: () => true,
        sendCommandBridgeMessage: () =>
          Effect.tryPromise({
            try: (signal) => {
              commandSignal = signal;
              return request();
            },
            catch: (error) => error as Error,
          }),
      },
      pageInteractions: {
        updateSelector: async () => undefined as never,
        getContentEntities: async () => [],
        openPageAndScrollToSelector: request,
      },
    };

    for (const isWebApp of [true, false]) {
      const { logic, logger, browser, events, reports } = await setup({
        entities: [OTHER_PAGE, otherText],
        isWebApp,
        overrides,
      });
      const opening = logic.anchorAndScrollToSelector(otherText.id);
      await logic.cleanup();
      if (isWebApp) expect(commandSignal?.aborted).toBe(true);
      failRequest(new Error("The extension stopped"));
      await opening;
      await new Promise((resolve) => setTimeout(resolve, 0));

      expect(logger.entries).toEqual([]);
      expect(reports).toEqual([]);
      expect(events).toEqual([]);
      expect(browser.openedUrls).toEqual([]);
    }
  });
});
