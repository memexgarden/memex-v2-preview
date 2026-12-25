// @vitest-environment happy-dom
import { Editor, type JSONContent } from "@tiptap/react";
import { describe, expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { YoutubeContentEntity } from "@app/common/features/page-interactions/types";
import { installExpectedConsoleCallTracker } from "@app/common/features/core/utils/expected-console";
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

describe("MemexEditorLogic start and pending commands", () => {
  it("registers the ready editor and releases it on cleanup", async () => {
    const { calls, globalLogic, logic, mount } = setupEditor({
      inputs: { content: doc(paragraph("First line")) },
    });
    expect(logic.getEditorRef().isReady()).toBe(false);
    expect(logic.state).toMatchObject({
      isEditorReady: false,
      isInitialCommandBootstrapComplete: true,
      isInitialDocumentPaintReady: true,
    });

    await mount();

    expect(calls).toEqual(["display", "ready"]);
    expect(globalLogic.getEditor(EDITOR_ID)).toBe(logic.getEditorRef());
    expect(logic.getEditorRef().isReady()).toBe(true);
    expect(logic.state).toMatchObject({
      isEditorReady: true,
      bootstrapEditorState: "success",
    });
    expect(outline(logic.getEditorRef().getEditorJSONState())).toEqual([
      "paragraph:First line",
    ]);

    await logic.cleanup();
    expect(globalLogic.getEditor(EDITOR_ID)).toBeNull();
  });

  it("starts with the queued document and runs the later commands in order", async () => {
    const { calls, globalLogic, logic, mount } = setupEditor({
      inputs: { content: doc(paragraph("Not shown")) },
      prepare: (global) => {
        global.enqueuePendingEditorCommand(EDITOR_ID, {
          target: "notes",
          operations: [
            {
              type: "setDocumentContent",
              content: doc(paragraph("Queued document")),
            },
            { type: "appendHtml", html: "<p>appended &amp; decoded</p>" },
          ],
        });
        global.enqueuePendingEditorCommand(EDITOR_ID, {
          target: "notes",
          operations: [{ type: "confirmEdit" }],
        });
      },
    });
    expect(logic.state.isInitialCommandBootstrapComplete).toBe(false);

    await mount();
    await settle(200);

    expect(logic.state.isInitialCommandBootstrapComplete).toBe(true);
    expect(calls).toEqual(["confirm:null", "display", "ready"]);
    expect(globalLogic.hasPendingEditorCommands(EDITOR_ID)).toBe(false);
    expect(globalLogic.state.activeEditorId).toBe(EDITOR_ID);
    expect(outline(logic.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:Queued document",
        "paragraph:appended & decoded",
      ]
    `);
  });

  it("shows a queued reference with its content entity", async () => {
    const { globalLogic, logic, mount } = setupEditor({
      inputs: { context: "agent-chat" },
      prepare: (global) =>
        global.enqueuePendingEditorCommand(EDITOR_ID, {
          target: "agent-chat",
          operations: [
            {
              type: "insertReference",
              contentEntityId: video.id,
              contentEntity: video,
            },
          ],
        }),
    });

    const editor = await mount();
    await settle(300);

    expect(globalLogic.hasPendingEditorCommands(EDITOR_ID)).toBe(false);
    expect(logic.state).toMatchObject({
      isInitialCommandBootstrapComplete: true,
      isInitialDocumentPaintReady: true,
    });
    const reference = editor.$doc.querySelector("memex-inline-reference");
    expect(reference?.attributes).toMatchObject({
      contentId: video.id,
      title: video.title,
      renderType: "small",
      youtubeId: video.external_id,
    });
    expect(
      logic
        .getInitialDocumentContentEntityResolver()
        .resolveContentEntityByAnyId(video.id)?.id,
    ).toBe(video.id);
  });

  it("keeps a command queued when the editor is not empty as it requires", async () => {
    const { globalLogic, logic, mount } = setupEditor({
      inputs: { content: doc(paragraph("Draft")) },
      prepare: (global) =>
        global.enqueuePendingEditorCommand(EDITOR_ID, {
          target: "notes",
          requireEmpty: true,
          operations: [{ type: "appendHtml", html: "<p>More</p>" }],
        }),
    });

    await mount();

    expect(globalLogic.hasPendingEditorCommands(EDITOR_ID)).toBe(true);
    expect(outline(logic.getEditorJSONState())).toEqual(["paragraph:Draft"]);
  });

  it("marks a command as done when the page closes while it runs", async () => {
    const { calls, globalLogic, logic, mount } = setupEditor({
      prepare: (global) =>
        global.enqueuePendingEditorCommand(EDITOR_ID, {
          target: "notes",
          operations: [
            {
              type: "setDocumentContent",
              content: doc(paragraph("Queued document")),
            },
            { type: "appendHtml", html: "<p>Last step</p>" },
          ],
        }),
    });
    const unsubscribe = logic.subscribe(() => {
      if (!logic.state.isEditorReady) return;
      unsubscribe();
      void logic.cleanup();
    });
    await mount();

    expect(globalLogic.hasPendingEditorCommands(EDITOR_ID)).toBe(false);
    expect(calls).toEqual([]);
  });

  it("keeps a command for the next editor when its editor goes first", async () => {
    const { globalLogic, logic, mount, wrapper } = setupEditor({
      prepare: (global) =>
        global.enqueuePendingEditorCommand(EDITOR_ID, {
          target: "notes",
          operations: [
            {
              type: "setDocumentContent",
              content: doc(paragraph("Queued document")),
            },
            { type: "appendHtml", html: "<p>Last step</p>" },
          ],
        }),
    });
    const createEditor = () =>
      new Editor({ ...logic.getEditorOptions(), element: wrapper });
    const unsubscribe = logic.subscribe(() => {
      if (!logic.state.isEditorReady) return;
      unsubscribe();
      queueMicrotask(() => first.destroy());
    });
    await logic.initialize();
    logic.setEditorWrapper(wrapper);
    const first = createEditor();
    await settle();
    expect(first.isDestroyed).toBe(true);
    expect(globalLogic.hasPendingEditorCommands(EDITOR_ID)).toBe(true);

    await mount();

    expect(globalLogic.hasPendingEditorCommands(EDITOR_ID)).toBe(false);
    expect(outline(logic.getEditorJSONState())).toEqual([
      "paragraph:Queued document",
      "paragraph:Last step",
    ]);
  });

  it("waits for a ready editor, and fails when it does not come in time", async () => {
    const { logic, mount } = setupEditor();
    await expect(
      logic.executeEditorCommand({
        target: "notes",
        requireReady: true,
        timeoutMs: 10,
        operations: [],
      }),
    ).rejects.toThrow(`Editor ${EDITOR_ID} is not ready`);

    const done = logic.executeEditorCommand({
      target: "notes",
      requireReady: true,
      operations: [{ type: "appendHtml", html: "<p>Late text</p>" }],
    });
    await mount();

    await expect(done).resolves.toBe(true);
    expect(logic.isEmpty()).toBe(false);
  });

  it("sends no message when the editor closes before it is ready", async () => {
    const { logic, globalLogic, seenEvents } = setupEditor();
    await logic.initialize();
    const done = logic.executeEditorCommand({
      target: "agent-chat",
      requireReady: true,
      operations: [{ type: "appendHtml", html: "<p>Question</p>" }],
      postAction: { type: "sendAgentChatMessage" },
    });
    await logic.cleanup();

    await expect(done).resolves.toBe(false);
    expect(seenEvents).toEqual([]);
    expect(globalLogic.state.activeEditorId).not.toBe(EDITOR_ID);
  });
});

describe("MemexEditorLogic document content", () => {
  it("sets, appends, inserts and clears content", async () => {
    const { logic, mount } = setupEditor();
    const editor = await mount();
    const ref = logic.getEditorRef();
    expect(ref.isEmpty()).toBe(true);

    ref.setContent(doc(paragraph("One")));
    ref.appendContent("<p>Two<br>Three</p><p> </p>");
    expect(outline(ref.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:One",
        "paragraph:Two",
        "paragraph:Three",
      ]
    `);

    ref.appendText(" more");
    ref.appendText("");
    editor.commands.setTextSelection(3);
    ref.insertStructuredContentAtCursor(doc(paragraph("New")), {
      startOnNewLine: true,
    });
    expect(outline(ref.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:On",
        "paragraph:New",
        "paragraph:e",
        "paragraph:Two",
        "paragraph:Three more",
      ]
    `);

    editor.commands.setTextSelection({ from: 1, to: 3 });
    expect(ref.getSelectedText()).toBe("On");
    ref.insertStructuredContentAtCursor({ type: "text", text: "Al" });
    ref.insertStructuredContentAtCursor(doc());
    expect(editor.getText()).toMatchInlineSnapshot(`
      "Al

      New

      e

      Two

      Three more"
    `);

    ref.clearContent();
    expect(ref.isEmpty()).toBe(true);
    expect(ref.getSelectedText()).toBe("");
  });

  it("counts a reference or an image as content, and white space as none", async () => {
    const { logic, mount } = setupEditor();
    await mount();

    logic.setContent(doc(paragraph("  "), { type: "paragraph" }));
    expect(logic.isEmpty()).toBe(true);
    logic.setContent(
      doc({
        type: "memex-block-reference",
        attrs: { contentId: video.id, referenceType: "youtube" },
      }),
    );
    expect(logic.isEmpty()).toBe(false);
  });

  it("stores references by ID and renders them from the cached entity", async () => {
    const { logic, mount } = setupEditor({
      inputs: {
        content: doc({
          type: "memex-reference",
          attrs: { contentId: video.id },
        }),
      },
    });
    const editor = await mount();

    expect(editor.getJSON().content?.[0]).toMatchObject({
      type: "memex-block-reference",
      attrs: { contentId: video.id, title: video.title },
    });
    expect(outline(logic.getEditorJSONState())).toEqual([
      `memex-reference:${video.id}`,
      "paragraph:",
    ]);
    // generateHTML gets the extensions of the editor, which Tiptap flattens again.
    const consoleCalls = installExpectedConsoleCallTracker([
      { method: "warn", messageIncludes: "Duplicate extension names found" },
    ]);
    onTestFinished(() => consoleCalls.restore());
    const html = logic.getEditorRef().getEditorHtmlState();
    expect(html).toContain(video.id);

    logic.updateReferenceNodeAttrs(video.id, { comment: "Checked" });
    expect(editor.getJSON().content?.[0]?.attrs).toMatchObject({
      contentId: video.id,
      comment: "Checked",
    });
  });

  it("follows new content only while it is read-only", async () => {
    const { inputs, logic, mount } = setupEditor({
      inputs: { editable: false, content: doc(paragraph("Old")) },
    });
    const editor = await mount();
    expect(logic.isEditable()).toBe(false);

    logic.receiveInputs({ ...inputs, content: doc(paragraph("New")) });
    logic.refreshEditorFromInputs();
    expect(editor.getText()).toBe("New");

    logic.appendContent("<p>Added</p>");
    expect(editor.isEditable).toBe(false);
    expect(editor.getText()).toContain("Added");

    logic.receiveInputs({
      ...inputs,
      editable: true,
      content: doc(paragraph("Newest")),
    });
    logic.refreshEditorFromInputs();
    expect(logic.isEditable()).toBe(true);
    expect(editor.getText()).not.toContain("Newest");
    logic.onCancel();
    expect(editor.getText()).toBe("Newest");
  });

  it("marks the search words in the document", async () => {
    const { mount, wrapper } = setupEditor({
      inputs: {
        content: doc(paragraph("As we may think")),
        highlightQuery: "may",
      },
    });
    await mount();
    expect(
      Array.from(
        wrapper.querySelectorAll(".search-highlight"),
        (element) => element.textContent,
      ),
    ).toEqual(["may"]);
  });

  it("puts a voice transcript in place of its placeholder", async () => {
    const { logic, mount } = setupEditor({
      inputs: { content: doc(paragraph("Hello world")) },
    });
    const editor = await mount();
    const ref = logic.getEditorRef();
    editor.commands.setTextSelection({ from: 7, to: 12 });

    expect(
      ref.insertVoiceProcessingPlaceholder({ id: "voice", label: "Listening" }),
    ).toBe(true);
    expect(ref.replaceVoiceProcessingPlaceholder("other", "there")).toBe(false);
    expect(ref.replaceVoiceProcessingPlaceholder("voice", doc())).toBe(false);
    expect(ref.replaceVoiceProcessingPlaceholder("voice", "there")).toBe(true);
    expect(editor.getText()).toBe("Hello there");
    expect(ref.removeVoiceProcessingPlaceholder("voice")).toBe(false);
  });
});
