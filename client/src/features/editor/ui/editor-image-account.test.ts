import { Editor } from "@tiptap/react";
import { expect, it, onTestFinished, vi } from "vitest";
import { getPublicImageUrl } from "@app/common/features/image-support/utils/image-url";
import {
  ONE_PIXEL_PNG,
  watchCloudCalls,
} from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { MemexEditorLogic } from "./memex-editor-logic";

runOnTestServer();

const UPLOAD = "upload-image";
// The shared app runs in Node and gives only its window and document.
const EDITOR_GLOBALS = [
  "getComputedStyle",
  "ShadowRoot",
  "requestAnimationFrame",
] as const;

/** An editor on a page with the real image upload, server and database. */
async function setup(options?: Parameters<typeof setupSharedReadApp>[0]) {
  const app = await setupSharedReadApp(options);
  const { globalLogic, uiServices, bgModules } = app;
  for (const name of EDITOR_GLOBALS) vi.stubGlobal(name, window[name]);
  const server = watchCloudCalls(app);
  const logic = new MemexEditorLogic({
    services: uiServices,
    globalLogic,
    bgModules,
    storage: undefined as never,
    initialInputs: {
      events: globalLogic.events,
      commandActions: globalLogic,
      editorId: "note-editor",
      editable: true,
      context: "notes",
      onConfirm: () => {},
      onCancel: () => {},
    },
  });
  const wrapper = document.createElement("div");
  document.body.append(wrapper);
  await logic.initialize();
  logic.setEditorWrapper(wrapper);
  const editor = new Editor({ ...logic.getEditorOptions(), element: wrapper });
  onTestFinished(async () => {
    await logic.cleanup();
    editor.destroy();
  });
  await expect.poll(() => logic.state.isEditorReady).toBe(true);
  const image = () =>
    editor.$doc.querySelector("memex-block-reference")?.attributes;
  return {
    ...app,
    server,
    image,
    insertImage: () =>
      logic.insertAndUploadImage({
        file: new File(
          [Buffer.from(ONE_PIXEL_PNG.bytes, "base64")],
          "pixel.png",
          { type: ONE_PIXEL_PNG.mimeType },
        ),
      }),
    /** The image has the address of the account whose files have it. */
    expectImageOf: async (userId: string, otherUserId: string) => {
      const imageId: string = image()?.contentId;
      expect(image()).toMatchObject({
        imageUrl: getPublicImageUrl(
          { userId, imageId },
          uiServices.runtimeConfig,
        ),
        comment: "",
      });
      expect(await server.storedFiles(userId)).toEqual([
        expect.objectContaining({
          name: expect.stringContaining(`${userId}/${imageId}`),
        }),
      ]);
      expect(await server.storedFiles(otherUserId)).toEqual([]);
    },
  };
}

it("shows the image of the account that uploaded it after an account change", async () => {
  const app = await setup();
  const answer = app.server.holdAnswer(UPLOAD);

  const inserted = app.insertImage();
  await answer.reached;
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  answer.release();
  await inserted;

  await app.expectImageOf(app.first.user.id, app.second.user.id);
});

it("shows an image that uploads before the page knows its user", async () => {
  const app = await setup({ signedOut: true });
  expect(app.globalLogic.state.user).toBeFalsy();

  await app.insertImage();

  await app.expectImageOf(app.first.user.id, app.second.user.id);
});

it("sends no image to the account that signs in before the page knows its user", async () => {
  const app = await setup({ signedOut: true });
  const request = app.server.holdRequest(UPLOAD);

  const inserted = app.insertImage();
  await request.reached;
  await app.switchTo(app.second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  request.release();
  await inserted;

  await app.expectImageOf(app.first.user.id, app.second.user.id);
});
