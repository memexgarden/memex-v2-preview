// @vitest-environment happy-dom
import { Editor, type JSONContent } from "@tiptap/react";
import { describe, expect, it, onTestFinished } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type {
  PageEntity,
  TagEntity,
  YoutubeContentEntity,
} from "@app/common/features/page-interactions/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { createGlobalUIPluginFactories } from "@/features/app-runtime/ui/create-global-ui-plugin-factories";
import webPage from "@/features/testing/fixtures/content-types/web.json";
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

const TAG: TagEntity = {
  // A tag of the landing demo library (public sample data).
  id: "22222222-2222-4222-8222-222222222203",
  name: "health",
  created_at: 0,
  updated_at: 0,
};

/** The saved page of the captured web fixture; Wikipedia serves this title. */
const page: PageEntity = {
  id: "0d6a3f0e-6a0c-4d2b-9a59-5f0b0c5a8a11",
  type: "web",
  url: webPage.url,
  normalized_url: "en.wikipedia.org/wiki/Memex",
  title: "Memex",
  created_at: 0,
  updated_at: 0,
};

/** happy-dom has no DragEvent with a data transfer. */
function createDropEvent(dataTransfer: DataTransfer): DragEvent {
  const event = new DragEvent("drop", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    dataTransfer: { value: dataTransfer },
    clientX: { value: 0 },
    clientY: { value: 0 },
  });
  return event;
}

function paste(editor: Editor, text: string, html?: string) {
  const clipboardData = new DataTransfer();
  clipboardData.setData("text/plain", text);
  if (html) clipboardData.setData("text/html", html);
  const event = new ClipboardEvent("paste", {
    bubbles: true,
    cancelable: true,
    clipboardData,
  });
  editor.view.dom.dispatchEvent(event);
  return event.defaultPrevented;
}

describe("MemexEditorLogic references", () => {
  it("adds a picked page to a note as a chip, and the page of the note as a block", async () => {
    const { inputs, logic, mount } = setupEditor({
      inputs: { content: doc(paragraph("See @jo")) },
      prepare: (global) => global.addContentEntitiesToCache([page]),
    });
    const editor = await mount();

    logic.handleMentionSelect({
      entity: page,
      rangeToDelete: { from: 5, to: 8 },
    });
    await settle();
    expect(outline(editor.getJSON())).toEqual([`paragraph:See |${page.id}| `]);
    expect(
      editor.$doc.querySelector("memex-inline-reference")?.attributes,
    ).toMatchObject({
      contentId: page.id,
      title: "Memex",
      referenceType: "page",
      renderType: "small",
    });

    logic.receiveInputs({ ...inputs, currentContentEntityId: page.id });
    logic.setContent(doc(paragraph("See")));
    editor.commands.setTextSelection(4);
    logic.handleMentionSelect({ entity: page });
    await settle();
    expect(outline(editor.getJSON())).toEqual([
      "paragraph:See",
      `memex-block-reference:${page.id}`,
      "paragraph:",
    ]);
    expect(editor.state.selection.$from.parent.type.name).toBe("paragraph");
  });

  it("adds a mention at the selection, in the empty line or at the end", async () => {
    const { inputs, logic, mount } = setupEditor({
      inputs: { context: undefined, type: "user" },
    });
    const editor = await mount();
    const ref = logic.getEditorRef();

    await ref.addMention({ contentId: video.id });
    expect(outline(ref.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "memex-reference:fcdff55f-ef24-5898-bda1-4df88a005236",
        "paragraph:",
      ]
    `);

    logic.setContent(doc(paragraph("Text"), paragraph("End")));
    editor.commands.setTextSelection(5);
    await ref.addMention({ contentId: video.id });
    expect(outline(ref.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:Text",
        "memex-reference:fcdff55f-ef24-5898-bda1-4df88a005236",
        "paragraph:",
        "paragraph:End",
      ]
    `);

    logic.receiveInputs({ ...inputs, editable: false });
    logic.refreshEditorFromInputs();
    logic.setContent(doc(paragraph("Text")));
    editor.commands.setTextSelection(1);
    await ref.addMention(
      { contentId: video.id },
      { appendIfNotEditable: true },
    );
    expect(outline(ref.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:Text",
        "memex-reference:fcdff55f-ef24-5898-bda1-4df88a005236",
        "paragraph:",
      ]
    `);
    expect(editor.isEditable).toBe(false);
  });

  it("adds a tag of the current page, and only its name in a search", async () => {
    const note = setupEditor();
    await note.mount();
    // Without a current page there is nothing to link the tag to.
    await note.logic.insertTagReference({ tag: TAG, editorRole: "user" });
    expect(note.logic.isEmpty()).toBe(true);

    const search = setupEditor({
      inputs: {
        context: undefined,
        editorState: "search",
        content: doc(paragraph("a #he")),
      },
    });
    const searchEditor = await search.mount();
    searchEditor.commands.focus();
    searchEditor.commands.setTextSelection(6);
    await search.logic.handleTagPickerSelect(TAG);
    expect(searchEditor.getText()).toBe("a #health ");
  });

  it("reports and shows a reference that cannot be inserted", async () => {
    const { errors, inputs, logic, mount, seenEvents } = setupEditor();
    await mount();
    const failure = new Error("The content cache is closed");
    const fail = () => {
      throw failure;
    };
    logic.receiveInputs({
      ...inputs,
      contentEntityResolver: {
        getContentEntitiesById: fail,
        getReferencesByContentEntityId: fail,
        getReferencesForContentEntityId: fail,
        resolveContentEntityByAnyId: fail,
      },
    });

    await logic.insertReferenceContent({ contentId: video.id }, "user");
    expect(errors).toEqual([
      {
        type: "captureError",
        error: failure,
        options: {
          context: "Memex editor reference insertion failed",
          errorClass: "red",
        },
      },
    ]);
    expect(seenEvents.at(-1)).toEqual({
      type: "showError",
      errorCategory: "red",
      message: "Could not insert the reference. Please try again.",
    });
    expect(logic.isEmpty()).toBe(true);
  });
});

describe("MemexEditorLogic paste and drop", () => {
  it("pastes chat text as lines and copied references as chips", async () => {
    const { logic, mount } = setupEditor({ inputs: { context: "agent-chat" } });
    const editor = await mount();

    expect(paste(editor, "one\r\ntwo")).toBe(true);
    expect(outline(logic.getEditorJSONState())).toEqual([
      "paragraph:one",
      "paragraph:two",
    ]);
    expect(paste(editor, "")).toBe(false);

    const source = setupEditor({
      inputs: {
        editorId: "source",
        content: doc(paragraph("Look at"), {
          type: "memex-reference",
          attrs: { contentId: video.id },
        }),
      },
    });
    const sourceEditor = await source.mount();
    const copied = sourceEditor.view.serializeForClipboard(
      sourceEditor.state.doc.slice(0, sourceEditor.state.doc.content.size),
    );
    logic.clearContent();
    expect(paste(editor, copied.text, copied.dom.innerHTML)).toBe(true);
    expect(outline(logic.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:Look at",
        "paragraph:fcdff55f-ef24-5898-bda1-4df88a005236",
        "paragraph:",
      ]
    `);
    expect(
      editor.$doc.querySelector("memex-inline-reference")?.attributes,
    ).toMatchObject({ contentId: video.id, title: video.title });
  });

  it("pastes one line in a search and plain text in a code block", async () => {
    const search = setupEditor({ inputs: { editorState: "search" } });
    const searchEditor = await search.mount();
    expect(paste(searchEditor, "one\n\ntwo")).toBe(true);
    expect(searchEditor.getText()).toBe("one two");

    const note = setupEditor({
      inputs: {
        content: doc({
          type: "codeBlock",
          content: [{ type: "text", text: "a" }],
        }),
      },
    });
    const noteEditor = await note.mount();
    noteEditor.commands.setTextSelection(2);
    expect(paste(noteEditor, "\nb")).toBe(true);
    expect(outline(note.logic.getEditorJSONState())[0]).toBe("codeBlock:a\nb");
  });

  it("drops a Memex reference at the pointer, and refuses an unusable image", async () => {
    const { logic, mount, seenEvents } = setupEditor({
      inputs: { context: "agent-chat", content: doc(paragraph("Look at")) },
    });
    const editor = await mount();
    const { handleDrop } = logic.getEditorOptions().editorProps;
    const view = { posAtCoords: () => ({ pos: 8 }) };

    const referenceData = new DataTransfer();
    referenceData.setData(
      "application/x-memex-reference",
      JSON.stringify({ contentId: video.id }),
    );
    const referenceDrop = createDropEvent(referenceData);
    expect(handleDrop(view, referenceDrop)).toBe(true);
    expect(referenceDrop.defaultPrevented).toBe(true);
    await settle();
    expect(outline(editor.getJSON())).toEqual([
      `paragraph:Look at |${video.id}| `,
    ]);

    const imageData = new DataTransfer();
    imageData.items.add(new File([], "empty.png", { type: "image/png" }));
    const imageDrop = createDropEvent(imageData);
    expect(handleDrop(view, imageDrop)).toBe(true);
    expect(seenEvents.at(-1)).toMatchObject({
      type: "showError",
      message: "Drag & Drop does not work for this image. Copy & Paste instead",
    });

    const textDrop = createDropEvent(new DataTransfer());
    expect(handleDrop(view, textDrop)).toBe(false);
    expect(textDrop.defaultPrevented).toBe(false);
  });
});
