// @vitest-environment happy-dom
import { Editor, type JSONContent } from "@tiptap/react";
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { CommonDatabase } from "@app/common/features/core/database/database-client-types";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { YoutubeContentEntity } from "@app/common/features/page-interactions/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import { setupMockChrome } from "@/features/app-runtime/utils/mock-chrome";
import type { ErrorHandlingBackgroundEvent } from "@/features/error-handling/logic/types";
import { OptionsScriptGlobalUILogic } from "@/features/global-ui-state/ui/options-script-global-ui-logic";
import { buildTestUser } from "@/features/global-ui-state/ui/test-fixtures/global-ui-harness";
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
import type { ContentScriptRemoteInterface } from "@/features/core/live/content-script/types";
import { createImageSupportBackground } from "@/features/core/live/create-image-support-background";
import type { OptionsScriptRemoteInterface } from "@/features/core/live/options-script/types";
import { setupBackgroundTestServices } from "@/features/core/live/services/background/test-background-services";
import { setupStorage } from "@/features/core/live/storage";
import { createDatabaseService } from "@/features/core/live/storage/database-service";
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
const OFFLINE_ORIGIN = "http://127.0.0.1:54321";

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

const IMAGE_ID = "6f0f4a7e-6f1f-4c53-9a60-3a3c1c7f4f11";
// A one-pixel PNG.
const IMAGE_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const imageFile = () =>
  new File(
    [Uint8Array.from(atob(IMAGE_BASE64), (char) => char.charCodeAt(0))],
    "pixel.png",
    { type: "image/png" },
  );

/** Background modules that store an image; each step can fail or wait. */
function setupImages(options?: {
  inputs?: Partial<MemexEditorLogicProps>;
  generateId?: () => Promise<string>;
  upload?: () => Promise<void>;
  imageSupport?: BackgroundAnswers[string];
}) {
  const uploads: Record<string, unknown>[] = [];
  const setup = setupEditor({
    inputs: options?.inputs,
    background: {
      pageInteractions: {
        generateContentId: options?.generateId ?? (async () => IMAGE_ID),
      },
      imageSupport: options?.imageSupport ?? {
        uploadImage: async (upload: Record<string, unknown>) => {
          uploads.push(upload);
          await options?.upload?.();
        },
      },
    },
  });
  return { ...setup, uploads };
}

/** The real image module. Its account server does not answer. */
async function createOfflineImageSupport() {
  const webExtAPIs = setupMockChrome({ tabId: 1, baseUrl: OFFLINE_ORIGIN });
  const transport = new DirectRpcTransport();
  const rpc = {
    contentScriptRpcClient:
      createRpcClient<ContentScriptRemoteInterface>(transport),
    optionsScriptRpcClient:
      createRpcClient<OptionsScriptRemoteInterface>(transport),
  };
  const db = createClient<CommonDatabase>(OFFLINE_ORIGIN, "offline");
  const services = setupBackgroundTestServices({
    ...rpc,
    webExtAPIs,
    db,
    getPublishableKey: () => "offline",
    getApiUrl: () => OFFLINE_ORIGIN,
    getFunctionsUrl: () => OFFLINE_ORIGIN,
  });
  const getCurrentUser = vi
    .spyOn(services.auth, "getCurrentUser")
    .mockRejectedValue(new Error("The account server is offline"));
  const logic = await createImageSupportBackground({
    ...rpc,
    webExtAPIs,
    services,
    storage: setupStorage({ database: createDatabaseService(db) }),
  });
  onTestFinished(async () => {
    await logic.cleanup();
    transport.destroy();
  });
  return {
    getCurrentUser,
    module: { uploadImage: logic.remoteInterface.uploadImage.bind(logic) },
  };
}

const imageAttrs = (editor: Editor) =>
  (
    editor.$doc.querySelector("memex-block-reference") ??
    editor.$doc.querySelector("memex-inline-reference")
  )?.attributes;

const deferred = () => {
  let resolve: () => void = () => {};
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("MemexEditorLogic images", () => {
  it("shows the image at once and uploads it", async () => {
    const gate = deferred();
    const { logic, mount, uploads } = setupImages({
      inputs: { content: doc(paragraph("Text")) },
      upload: () => gate.promise,
    });
    const editor = await mount();

    const done = logic.insertAndUploadImage({
      file: imageFile(),
      insertAt: 5,
      originalUrl: "https://en.wikipedia.org/wiki/Memex",
    });
    await settle();
    expect(imageAttrs(editor)).toMatchObject({
      contentId: IMAGE_ID,
      referenceType: "image",
      renderType: "big",
      imageUrl: expect.stringMatching(/^blob:/),
    });
    expect(uploads).toEqual([
      expect.objectContaining({
        id: IMAGE_ID,
        bytes: IMAGE_BASE64,
        mimeType: "image/png",
        fileName: "pixel.png",
        originalUrl: "https://en.wikipedia.org/wiki/Memex",
        isReference: true,
      }),
    ]);

    gate.resolve();
    await done;
    // Without a signed-in user there is no public URL for the image.
    expect(imageAttrs(editor)).toMatchObject({
      contentId: IMAGE_ID,
      imageUrl: null,
      renderType: "big",
      comment: "",
    });
  });

  it("keeps the image address of the account that uploaded it", async () => {
    const gate = deferred();
    const { globalLogic, logic, mount } = setupImages({
      upload: () => gate.promise,
    });
    const editor = await mount();
    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "first-user" }));

    const done = logic.insertAndUploadImage({ file: imageFile() });
    await settle();
    globalLogic.acceptAuthenticatedUser(buildTestUser({ id: "second-user" }));
    gate.resolve();
    await done;

    expect(imageAttrs(editor)?.imageUrl).toContain("first-user");
  });

  it("puts a pasted chat image where the paste happened", async () => {
    const gate = deferred();
    const { logic, mount } = setupImages({
      inputs: { context: "agent-chat", content: doc(paragraph("Look here")) },
      generateId: async () => {
        await gate.promise;
        return IMAGE_ID;
      },
    });
    const editor = await mount();
    editor.commands.setTextSelection(5);

    const clipboardData = new DataTransfer();
    clipboardData.items.add(imageFile());
    editor.view.dom.dispatchEvent(
      new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData,
      }),
    );
    editor.commands.insertContentAt(1, "Please ");
    gate.resolve();
    await settle();
    expect(outline(logic.getEditorJSONState())).toMatchInlineSnapshot(`
      [
        "paragraph:Please Look |6f0f4a7e-6f1f-4c53-9a60-3a3c1c7f4f11| here",
      ]
    `);
    expect(imageAttrs(editor)).toMatchObject({ contentId: IMAGE_ID });
  });

  it("marks the image when the upload fails", async () => {
    const imageSupport = await createOfflineImageSupport();
    const { logic, mount } = setupImages({
      imageSupport: imageSupport.module,
    });
    const editor = await mount();

    await logic.insertAndUploadImage({ file: imageFile() });
    expect(imageSupport.getCurrentUser).toHaveBeenCalled();
    expect(imageAttrs(editor)).toMatchObject({
      contentId: IMAGE_ID,
      imageUrl: null,
      comment: "Upload failed",
    });
  });

  it("reports and shows that the image got no ID", async () => {
    const { errors, logic, mount, seenEvents, uploads } = setupImages({
      generateId: async () => {
        throw new Error("No ID");
      },
    });
    await mount();

    await logic.insertAndUploadImage({ file: imageFile() });
    expect(errors).toEqual([
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "Memex editor image reference creation failed",
          errorClass: "red",
        },
      }),
    ]);
    expect(seenEvents.at(-1)).toMatchObject({
      type: "showError",
      message: "Could not insert the image. Please try again.",
    });
    expect(uploads).toEqual([]);
    expect(logic.isEmpty()).toBe(true);
  });

  it("reports that the place of a chat image is gone", async () => {
    const gate = deferred();
    const { errors, logic, mount, seenEvents, uploads } = setupImages({
      inputs: { context: "agent-chat", content: doc(paragraph("Look here")) },
      generateId: async () => {
        await gate.promise;
        return IMAGE_ID;
      },
    });
    const editor = await mount();
    editor.commands.setTextSelection(5);

    const done = logic.insertAndUploadImage({ file: imageFile() });
    logic.setContent(doc(paragraph("Other")));
    gate.resolve();
    await done;
    expect(errors).toHaveLength(1);
    expect(seenEvents.at(-1)).toMatchObject({
      type: "showError",
      message: "Could not insert the image at the original cursor position.",
    });
    expect(uploads).toEqual([]);
  });

  it("uploads the image when the Logic cleans up before the image has an ID and the editor stays alive", async () => {
    const gate = deferred();
    const { logic, mount, uploads } = setupImages({
      generateId: async () => {
        await gate.promise;
        return IMAGE_ID;
      },
    });
    await mount();

    const done = logic.insertAndUploadImage({ file: imageFile() });
    await logic.cleanup();
    gate.resolve();
    await done;
    expect(uploads).toEqual([expect.objectContaining({ id: IMAGE_ID })]);
  });

  it("shows and reports that the editor closed before the image had an ID", async () => {
    const gate = deferred();
    const { errors, logic, mount, seenEvents, uploads } = setupImages({
      generateId: async () => {
        await gate.promise;
        return IMAGE_ID;
      },
    });
    const editor = await mount();

    const done = logic.insertAndUploadImage({ file: imageFile() });
    editor.destroy();
    gate.resolve();
    await done;
    expect(errors).toEqual([
      expect.objectContaining({
        type: "captureError",
        options: {
          context: "Memex editor closed before the image insertion",
          errorClass: "red",
        },
      }),
    ]);
    expect(seenEvents.at(-1)).toMatchObject({
      type: "showError",
      message: "Could not insert the image. Please try again.",
    });
    expect(uploads).toEqual([]);
  });

  it("keeps the address of a page image that the user drops as a file", async () => {
    const { logic, mount, uploads } = setupImages({
      inputs: { content: doc(paragraph("Text")) },
    });
    await mount();
    const { handleDrop } = logic.getEditorOptions().editorProps;
    const view = { posAtCoords: () => ({ pos: 5 }) };
    const pageImage = document.createElement("img");
    pageImage.src = `https://i.ytimg.com/vi/${steveJobsVideo.videoId}/hqdefault.jpg`;
    document.body.append(pageImage);
    onTestFinished(() => pageImage.remove());
    const drag = (type: "dragstart" | "dragend") =>
      pageImage.dispatchEvent(new Event(type, { bubbles: true }));
    const dropFile = async () => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(imageFile());
      const event = new DragEvent("drop", { bubbles: true, cancelable: true });
      Object.defineProperties(event, {
        dataTransfer: { value: dataTransfer },
        clientX: { value: 0 },
        clientY: { value: 0 },
      });
      expect(handleDrop(view, event)).toBe(true);
      await settle();
    };

    drag("dragstart");
    await dropFile();
    await dropFile();
    drag("dragstart");
    drag("dragend");
    await dropFile();
    expect(uploads.map((upload) => upload.originalUrl)).toEqual([
      pageImage.src,
      "",
      "",
    ]);
  });
});
