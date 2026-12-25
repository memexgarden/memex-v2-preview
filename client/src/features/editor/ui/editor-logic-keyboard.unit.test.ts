// @vitest-environment happy-dom
import { Editor, type JSONContent } from "@tiptap/react";
import { describe, expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { YoutubeContentEntity } from "@app/common/features/page-interactions/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import steveJobsVideo from "@/features/testing/fixtures/content-types/youtube-video-steve-jobs-boCM-3W6-Sk.json";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import {
  createRpcClient,
  createRpcServer,
} from "@/features/web-extension-rpc/utils/web-extension-rpc";
import { DirectRpcTransport } from "@/features/web-extension-rpc/utils/transports/direct";
import { setupContentScriptTestServices } from "@/features/core/live/services/content-script/test-content-script-services";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { MemexEditorLogic } from "./memex-editor-logic";
import type { MemexEditorLogicProps } from "../types";
import type { ExternalReferenceSearchRequest } from "../types";

/** A saved video, built from the captured YouTube fixture. */
const video: YoutubeContentEntity = {
  id: mapSharedContentIdDeterministicSync({
    type: "youtube",
    externalId: steveJobsVideo.videoId,
  }),
  type: "youtube",
  external_id: steveJobsVideo.videoId,
  url: steveJobsVideo.url,
  title: steveJobsVideo.videoInfo.title,
  description: steveJobsVideo.videoInfo.description,
  channel_id: steveJobsVideo.videoInfo.channel_id,
  channel_title: steveJobsVideo.videoInfo.channel_title,
  published_at: 0,
  created_at: 0,
  updated_at: 0,
};

const EDITOR_ID = "test-editor";

type BackgroundAnswers = Record<
  string,
  Record<string, (...args: never[]) => Promise<unknown>>
>;

const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));

const paragraph = (text: string): JSONContent => ({
  type: "paragraph",
  content: [{ type: "text", text }],
});

const doc = (...content: JSONContent[]): JSONContent => ({
  type: "doc",
  content,
});

/** The top-level nodes of a document, each as its type and its text or ID. */
const outline = (content: JSONContent) =>
  (content.content ?? []).map((node) => {
    const parts = (node.content ?? [node]).map(
      (child) => child.text ?? child.attrs?.contentId ?? "",
    );
    return `${node.type}:${parts.join("|")}`;
  });

/**
 * Builds the editor Logic with the real global UI Logic and fake background
 * modules. `mount` gives it a real Tiptap editor, as the component does.
 */
function setupEditor(options?: {
  inputs?: Partial<MemexEditorLogicProps>;
  background?: BackgroundAnswers;
  prepare?: (globalLogic: OptionsScriptGlobalUILogic) => void;
}) {
  const errors: ErrorHandlingBackgroundEvent[] = [];
  const errorEvents = new EventEmitter<ErrorHandlingBackgroundEvent>();
  errorEvents.listen((event) => {
    errors.push(event);
  });
  const runtimeConfig = createAppRuntimeConfig();
  const webExtAPIs = setupMockChrome({
    tabId: 1,
    baseUrl: runtimeConfig.publicOrigin,
  });
  const rpcTransport = new DirectRpcTransport();
  createRpcServer(rpcTransport, {
    ...Object.fromEntries(
      Object.entries(options?.background ?? {}).map(([name, methods]) => [
        name,
        { events: new EventEmitter<unknown>(), remoteInterface: methods },
      ]),
    ),
    errorHandling: { events: errorEvents, remoteInterface: {} },
  });
  const bgModules =
    createRpcClient<BackgroundModuleRemoteInterfaces>(rpcTransport);
  const services = {
    ...setupContentScriptTestServices({
      webExtAPIs,
      window,
      document,
      runtimeConfig,
      bgModules,
    }),
    logger: new MemoryLoggerService(),
    webExtension: new WebExtensionService({ runtime: webExtAPIs.runtime }),
  };
  const globalLogic = new OptionsScriptGlobalUILogic({
    services,
    bgModules,
    rpcTransport,
    createPluginFactories: createGlobalUIPluginFactories,
    initialInputs: { closeTab: () => {} },
  });
  globalLogic.addContentEntitiesToCache([video]);
  options?.prepare?.(globalLogic);

  const events = new EventEmitter<ExtUIEvent>();
  const seenEvents: ExtUIEvent[] = [];
  events.listen((event) => {
    seenEvents.push(event);
  });
  const calls: string[] = [];
  const inputs: MemexEditorLogicProps = {
    events,
    commandActions: {
      addContentEntitiesToCache: (entities) =>
        globalLogic.addContentEntitiesToCache(entities),
      setActiveEditorId: (editorId) => globalLogic.setActiveEditorId(editorId),
    },
    editorId: EDITOR_ID,
    editable: true,
    context: "notes",
    onConfirm: (confirmOptions) => {
      calls.push(`confirm:${JSON.stringify(confirmOptions ?? null)}`);
    },
    onCancel: () => {
      calls.push("cancel");
    },
    onEditorReady: () => {
      calls.push("ready");
    },
    onInitialDisplayReady: () => {
      calls.push("display");
    },
    ...options?.inputs,
  };
  const logic = new MemexEditorLogic({
    services,
    globalLogic,
    bgModules,
    storage: undefined as never,
    initialInputs: inputs,
  });
  const wrapper = document.createElement("div");
  document.body.append(wrapper);

  const mount = async () => {
    await logic.initialize();
    logic.setEditorWrapper(wrapper);
    const editor = new Editor({
      ...logic.getEditorOptions(),
      element: wrapper,
    });
    onTestFinished(async () => {
      await logic.cleanup();
      editor.destroy();
      wrapper.remove();
    });
    await settle();
    return editor;
  };

  return {
    calls,
    errors,
    events,
    globalLogic,
    inputs,
    logic,
    mount,
    seenEvents,
    services,
    wrapper,
  };
}

function press(editor: Editor, key: string, init?: KeyboardEventInit) {
  const event = new KeyboardEvent("keydown", {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

const eventTypes = (events: ExtUIEvent[]) => events.map(({ type }) => type);

describe("MemexEditorLogic keyboard", () => {
  it("confirms a note with Ctrl+Enter, and cancels with Escape", async () => {
    const { calls, logic, mount } = setupEditor({
      inputs: { content: doc(paragraph("Draft")) },
    });
    const editor = await mount();
    calls.length = 0;

    press(editor, "Enter", { ctrlKey: true });
    press(editor, "Enter", { metaKey: true, shiftKey: true });
    press(editor, "Escape");
    expect(calls).toEqual([
      'confirm:{"saveAsPrivate":false}',
      'confirm:{"saveAsPrivate":true}',
      "cancel",
    ]);

    logic.getEditorRef().confirmEdit();
    logic.getEditorRef().cancelEdit();
    expect(calls).toHaveLength(3);
    logic.confirmEdit({ instantExecute: true });
    expect(calls.at(-1)).toBe('confirm:{"instantExecute":true}');
  });

  it("sends a chat message with Enter, and adds a line with Shift+Enter", async () => {
    const { calls, logic, mount } = setupEditor({
      inputs: { context: "agent-chat", content: doc(paragraph("Question")) },
    });
    const editor = await mount();
    calls.length = 0;
    editor.commands.setTextSelection(9);

    press(editor, "Enter", { shiftKey: true });
    expect(outline(logic.getEditorJSONState())).toEqual([
      "paragraph:Question",
      "paragraph:",
    ]);
    press(editor, "Enter", { repeat: true });
    expect(calls).toEqual([]);
    press(editor, "Enter");
    expect(calls).toEqual(['confirm:{"saveAsPrivate":false}']);
  });

  it("writes a code block in the chat with Enter", async () => {
    const { calls, logic, mount } = setupEditor({
      inputs: { context: "agent-chat", content: doc(paragraph("```ts")) },
    });
    const editor = await mount();
    calls.length = 0;
    editor.commands.setTextSelection(6);

    press(editor, "Enter");
    expect(editor.isActive("codeBlock")).toBe(true);
    editor.commands.insertContent("  const a = 1;");
    press(editor, "Enter");
    expect(outline(logic.getEditorJSONState())).toEqual([
      "codeBlock:  const a = 1;\n  ",
      "paragraph:",
    ]);
    expect(calls).toEqual([]);
    expect(logic.isEmpty()).toBe(false);
  });

  it("gives other keys to the owner and keeps them from the page", async () => {
    const keys: string[] = [];
    const { mount, wrapper } = setupEditor({
      inputs: { onKeyDown: (event) => keys.push(event.key) },
    });
    const editor = await mount();
    const reachedPage: string[] = [];
    wrapper.addEventListener("keydown", (event) => reachedPage.push(event.key));

    press(editor, "a");
    press(editor, "Escape");
    expect(keys).toEqual(["a"]);
    expect(reachedPage).toEqual([]);
  });
});

describe("MemexEditorLogic mention and tag popups", () => {
  const position = { x: 1, y: 2 };

  it("opens and closes the popups for events of its own editor", async () => {
    const { events, logic, mount } = setupEditor();
    await mount();

    await events.emit({
      type: "mentionStart",
      editorInstanceId: "other-editor",
      query: "",
      position,
    });
    expect(logic.state.mentionState).toBeNull();
    await events.emit({
      type: "mentionStart",
      editorInstanceId: EDITOR_ID,
      query: "jobs",
      position,
    });
    expect(logic.state.mentionState).toEqual({
      isActive: true,
      query: "jobs",
      position,
    });
    await events.emit({ type: "mentionClose", editorInstanceId: EDITOR_ID });
    expect(logic.state.mentionState).toBeNull();

    await events.emit({
      type: "tagPickerStart",
      editorInstanceId: EDITOR_ID,
      query: "he",
      position,
    });
    expect(logic.state.tagPickerState).toEqual({
      isActive: true,
      query: "he",
      position,
    });
    await events.emit({ type: "tagPickerClose", editorInstanceId: EDITOR_ID });
    expect(logic.state.tagPickerState).toBeNull();
  });

  it("sends the navigation keys to the open popup", async () => {
    const { calls, logic, mount, seenEvents } = setupEditor();
    const editor = await mount();
    calls.length = 0;
    seenEvents.length = 0;

    logic.openMentionPopup("", position);
    expect(press(editor, "x")).toBe(false);
    expect(press(editor, "ArrowDown")).toBe(true);
    expect(press(editor, "Enter")).toBe(true);
    expect(eventTypes(seenEvents)).toEqual([
      "mentionKeyDown",
      "mentionKeyDown",
    ]);
    logic.closeMentionPopupAndEmit();
    expect(logic.state.mentionState).toBeNull();

    seenEvents.length = 0;
    logic.openTagPickerPopup("", position);
    expect(press(editor, "x")).toBe(false);
    expect(press(editor, "ArrowUp")).toBe(true);
    // After a navigation key, the popup keeps the text keys from the document.
    expect(press(editor, "x")).toBe(true);
    expect(press(editor, "Escape")).toBe(true);
    expect(eventTypes(seenEvents)).toEqual([
      "tagPickerKeyDown",
      "tagPickerClose",
    ]);
    logic.closeTagPickerPopupAndEmit();
    expect(logic.state.tagPickerState).toBeNull();
    expect(press(editor, "x")).toBe(false);
    expect(calls).toEqual([]);
  });

  it("opens the reference search of the owner and removes the typed trigger", async () => {
    const requests: (ExternalReferenceSearchRequest | null)[] = [];
    const { events, logic, mount } = setupEditor({
      inputs: {
        content: doc(paragraph("See @jo")),
        onReferenceSearchStateChange: (request) => requests.push(request),
      },
    });
    const editor = await mount();
    editor.commands.setTextSelection(8);

    await events.emit({
      type: "mentionStart",
      editorInstanceId: EDITOR_ID,
      query: "jo",
      range: { from: 5, to: 8 },
      position,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.editorId).toBe(EDITOR_ID);
    expect(editor.getText()).toBe("See ");

    requests[0]?.onClose();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toBeNull();
    expect(logic.state.mentionState).toBeNull();

    logic.openMentionPopup("", position);
    await logic.cleanup();
    expect(requests.at(-1)).toBeNull();
    expect(requests).toHaveLength(4);
  });
});

describe("MemexEditorLogic focus", () => {
  it("focuses the document at the last selection or at the end", async () => {
    const focused: string[] = [];
    const { globalLogic, logic, mount, wrapper } = setupEditor({
      inputs: {
        content: doc(paragraph("First"), paragraph("Second")),
        onFocus: () => focused.push("focus"),
      },
    });
    const editor = await mount();
    const ref = logic.getEditorRef();
    editor.commands.setTextSelection({ from: 2, to: 4 });

    ref.focus();
    await settle();
    expect(ref.isFocused()).toBe(true);
    expect(globalLogic.state.activeEditorId).toBe(EDITOR_ID);
    expect(ref.getSelectedText()).toBe("ir");
    ref.focusEndWithoutHostScroll(true);
    expect(editor.state.selection.from).toBe(14);
    ref.focusWithoutHostScroll();
    expect(editor.state.selection.from).toBe(14);
    expect(focused.length).toBeGreaterThan(1);

    wrapper.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(ref.isFocused()).toBe(true);
    document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(ref.isFocused()).toBe(false);
  });

  it("focuses once when the owner asks for it, unless something else has focus", async () => {
    const { inputs, logic, mount } = setupEditor();
    const editor = await mount();
    const field = document.createElement("input");
    document.body.append(field);
    onTestFinished(() => field.remove());
    field.focus();

    logic.receiveInputs({
      ...inputs,
      focusWhenReady: true,
      keepOtherFocus: true,
    });
    logic.refreshEditorFromInputs();
    expect(editor.isFocused).toBe(false);

    logic.receiveInputs(inputs);
    logic.refreshEditorFromInputs();
    logic.receiveInputs({ ...inputs, focusWhenReady: true });
    logic.refreshEditorFromInputs();
    expect(document.activeElement).toBe(editor.view.dom);
    field.focus();
    logic.refreshEditorFromInputs();
    expect(document.activeElement).toBe(field);
  });

  it.each([
    [
      "text is selected on the page",
      () => {
        const passage = document.createElement("p");
        passage.textContent = video.description;
        document.body.append(passage);
        document.getSelection()?.selectAllChildren(passage);
        return passage;
      },
    ],
    [
      "the person writes in another editor",
      () => {
        // The injected UI is in a shadow root.
        const host = document.createElement("div");
        const otherEditor = document.createElement("div");
        otherEditor.contentEditable = "true";
        otherEditor.tabIndex = 0;
        host.attachShadow({ mode: "open" }).append(otherEditor);
        document.body.append(host);
        otherEditor.focus();
        return host;
      },
    ],
  ])(
    "does not take the focus when it appears while %s",
    async (_use, useText) => {
      const { mount, logic } = setupEditor({
        inputs: { focusWhenReady: true, keepTextInUse: true },
      });
      const used = useText();
      onTestFinished(() => {
        document.getSelection()?.removeAllRanges();
        used.remove();
      });
      const selected = document.getSelection()?.toString();
      const focused = document.activeElement;

      const editor = await mount();
      expect(editor.isFocused).toBe(false);
      expect(document.activeElement).toBe(focused);
      expect(document.getSelection()?.toString()).toBe(selected);

      // Not later either, when the person is done with the text.
      document.getSelection()?.removeAllRanges();
      logic.refreshEditorFromInputs();
      expect(editor.isFocused).toBe(false);
    },
  );

  it("takes the focus when it appears after the press of a button", async () => {
    const { mount } = setupEditor({
      inputs: { focusWhenReady: true, keepTextInUse: true },
    });
    const send = document.createElement("button");
    document.body.append(send);
    onTestFinished(() => send.remove());
    send.focus();

    const editor = await mount();
    expect(document.activeElement).toBe(editor.view.dom);
  });

  it("opens the tag popup again after a restart", async () => {
    const { events, logic, mount } = setupEditor();
    await mount();
    await logic.cleanup();
    await logic.initialize();

    await events.emit({
      type: "tagPickerStart",
      editorInstanceId: EDITOR_ID,
      query: "read",
      position: { x: 10, y: 20 },
    });

    expect(logic.state.tagPickerState).toMatchObject({
      isActive: true,
      query: "read",
    });
  });
});
