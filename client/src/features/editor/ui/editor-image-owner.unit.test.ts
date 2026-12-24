import { expect, it, onTestFinished, vi } from "vitest";
import { Editor } from "@tiptap/react";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import {
  holdCloudCalls,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MemexEditorLogic } from "./memex-editor-logic";

it("keeps the address of the uploader when the account changes during the upload", async () => {
  const app = await setupSharedReadApp();
  const { globalLogic, firstUser, secondUser } = app;
  for (const name of [
    "getComputedStyle",
    "getSelection",
    "HTMLElement",
    "MutationObserver",
    "Node",
    "ShadowRoot",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ]) {
    vi.stubGlobal(name, Reflect.get(window, name));
  }
  const uploads = holdCloudCalls<{ id: string }>(app.cloud, "upload-image");
  const ready = Promise.withResolvers<void>();
  const logic = new MemexEditorLogic({
    services: app.uiServices,
    globalLogic,
    bgModules: app.bgModules,
    storage: undefined as never,
    initialInputs: {
      events: new EventEmitter<ExtUIEvent>(),
      editorId: "image-owner",
      editable: true,
      context: "notes",
      content: { type: "doc", content: [{ type: "paragraph" }] },
      commandActions: {
        addContentEntitiesToCache: globalLogic.addContentEntitiesToCache,
        setActiveEditorId: globalLogic.setActiveEditorId,
      },
      onConfirm: () => {},
      onCancel: () => {},
      onEditorReady: () => ready.resolve(),
    },
  });
  await logic.initialize();
  const element = document.createElement("div");
  document.body.append(element);
  logic.setEditorWrapper(element);
  const editor = new Editor({ ...logic.getEditorOptions(), element });
  onTestFinished(async () => {
    await logic.cleanup();
    editor.destroy();
  });
  await ready.promise;

  const inserting = logic.insertAndUploadImage({
    file: new File([new Uint8Array([1])], "pixel.png", { type: "image/png" }),
  });
  const upload = await uploads.next();
  await app.switchTo(app.second);
  globalLogic.acceptAuthenticatedUser(secondUser);
  upload.reply.resolve({ entity: { contentEntityId: upload.input.id } });
  await inserting;

  const url = editor.$doc.querySelector("memex-block-reference")?.attributes
    .imageUrl;
  expect(url).toContain(`${firstUser.id}/${upload.input.id}`);
}, 30_000);
