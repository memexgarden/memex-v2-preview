// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { buildReferenceRuntime } from "@/features/editor/utils/reference-utils";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import type { AIChatState } from "./ai-chat-logic-types";
import { STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID } from "./test-fixtures/steve-jobs-d-conference-localhost-copy";
import { setupChatStreamLifecycleTest } from "./test-fixtures/ai-chat-stream-lifecycle-harness";

const THREAD_ID = STEVE_JOBS_D_CONFERENCE_LOCALHOST_THREAD_ID;

async function setup() {
  const test = await setupChatStreamLifecycleTest();
  onTestFinished(test.dispose);
  return test;
}

function sidebarState(state: Readonly<AIChatState>) {
  return {
    show: state.showThreadHistory,
    open: state.isThreadHistorySidebarOpen,
    mode: state.threadHistorySidebarMode,
  };
}

function elementWithSize(size: { width?: number; height?: number }) {
  const element = document.createElement("div");
  vi.spyOn(element, "getBoundingClientRect").mockReturnValue({
    width: size.width ?? 0,
    height: size.height ?? 0,
  } as DOMRect);
  return element;
}

describe("AIChatLogic thread history sidebar", () => {
  it("opens, previews, locks and closes the sidebar", async () => {
    const { logic } = await setup();
    const steps: Array<ReturnType<typeof sidebarState>> = [];
    const step = () => steps.push(sidebarState(logic.state));

    logic.showThreadHistory();
    step();
    logic.hideThreadHistory();
    step();
    logic.previewThreadHistorySidebarOverlay();
    step();
    logic.closeThreadHistorySidebarOverlayPreview();
    step();
    logic.lockThreadHistorySidebar();
    step();
    logic.toggleThreadHistorySidebarMode();
    step();
    logic.toggleThreadHistorySidebar();
    step();
    logic.toggleThreadHistorySidebar();
    step();
    logic.hideThreadHistorySidebar();
    step();

    expect(steps).toMatchInlineSnapshot(`
      [
        {
          "mode": "locked",
          "open": true,
          "show": true,
        },
        {
          "mode": "locked",
          "open": false,
          "show": false,
        },
        {
          "mode": "overlay",
          "open": true,
          "show": true,
        },
        {
          "mode": "overlay",
          "open": false,
          "show": false,
        },
        {
          "mode": "locked",
          "open": true,
          "show": true,
        },
        {
          "mode": "overlay",
          "open": true,
          "show": true,
        },
        {
          "mode": "overlay",
          "open": false,
          "show": false,
        },
        {
          "mode": "overlay",
          "open": true,
          "show": true,
        },
        {
          "mode": "overlay",
          "open": false,
          "show": false,
        },
      ]
    `);
  });

  it("opens and closes the menu of a thread", async () => {
    const { logic } = await setup();
    const target = document.createElement("button");

    logic.openThreadHistoryMenu("thread-1", target);
    expect(logic.state.threadHistoryMenu).toEqual({
      threadId: "thread-1",
      target,
    });
    logic.closeThreadHistoryMenu();
    expect(logic.state.threadHistoryMenu).toBeNull();
  });

  it("measures the chat surface and the composer overlay", async () => {
    const { logic } = await setup();

    logic.setChatSurfaceElement(elementWithSize({ width: 320.4 }));
    expect(logic.state.threadHistorySidebarAvailableWidth).toBe(320);
    logic.setChatSurfaceElement(elementWithSize({ width: 640.6 }));
    expect(logic.state.threadHistorySidebarAvailableWidth).toBe(641);
    logic.setThreadComposerOverlayElement(elementWithSize({ height: 79.2 }));
    expect(logic.state.threadComposerOverlayHeight).toBe(80);
    logic.setChatSurfaceElement(null);
    logic.setThreadComposerOverlayElement(null);
  });

  it("reports when the message list scrolls", async () => {
    const { logic, globalLogic } = await setup();
    const scrolled: boolean[] = [];
    logic.receiveInputs({
      events: globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      buildReferenceRuntime,
      displayContext: "dashboard",
      hasUser: true,
      hasAuthSession: true,
      onMainContentScrolledChange: (value: boolean) => scrolled.push(value),
    });
    const list = document.createElement("div");
    list.scrollTop = 40;

    logic.handleMessageListScroll({ target: list, currentTarget: list });
    logic.handleMessageListScroll({
      target: document.createElement("span"),
      currentTarget: list,
    });

    expect(scrolled).toEqual([true]);
  });
});

describe("AIChatLogic main view", () => {
  it("marks the initial editors of a new chat as ready", async () => {
    const { logic } = await setup();

    expect(logic.composer.isInitialComposerEditorReady("editor-a")).toBe(false);
    logic.composer.markInitialComposerEditorReady("editor-a");
    logic.composer.markInitialComposerEditorReady("editor-a");

    expect(logic.composer.isInitialComposerEditorReady("editor-a")).toBe(true);
    expect(logic.state.readyInitialComposerEditorIds).toEqual([
      "new-thread:editor-a",
    ]);
  });

  it("marks a loaded thread as ready when all its editors are ready", async () => {
    const { logic } = await setup();
    await logic.loadThread(THREAD_ID);

    for (const message of logic.state.messages) {
      logic.composer.markInitialComposerEditorReady(
        message.llmMessage?.role === "assistant"
          ? `ai-chat-${message.id}`
          : logic.getEditorCacheId(message.id.toString()),
      );
    }

    expect(logic.composer.isInitialComposerEditorReady("initial-thread")).toBe(
      true,
    );
  });

  it("animates the vanilla chat entry once per visible surface", async () => {
    const { logic } = await setup();
    const animate = (isSurfaceActive: boolean) =>
      logic.shouldAnimateVanillaChatEntry({
        isVanillaChatThread: true,
        isSurfaceActive,
        isReadOnly: false,
      });

    expect([
      animate(true),
      animate(true),
      animate(false),
      animate(true),
    ]).toEqual([true, false, false, true]);
  });

  it("highlights the target message after the thread renders", async () => {
    const { logic } = await setup();
    await logic.loadThread(THREAD_ID, { targetMessageId: 2 });
    const list = document.createElement("div");
    const target = document.createElement("div");
    target.id = "message-2";
    list.append(target);

    logic.setMessageListElement(list);
    logic.syncMainViewAfterRender();

    expect(logic.state.highlightedMessageId).toBe(2);
    expect(
      list.style.getPropertyValue("--memex-ai-chat-message-list-height"),
    ).toMatchInlineSnapshot(`"0px"`);
  });
});
