import { Effect } from "effect";
import { expect, it } from "vitest";
import { ONE_PIXEL_PNG } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { setupTooltipApp } from "./test-tooltip-app";

/** A tooltip that saves a highlight with an image that is still loading. */
async function setup() {
  const app = await setupTooltipApp();
  const requested = Promise.withResolvers<void>();
  const loaded = Promise.withResolvers<void>();
  app.uiServices.contentExtraction.fetchImage = () =>
    Effect.promise(async () => {
      requested.resolve();
      await loaded.promise;
      return {
        bytesBase64: ONE_PIXEL_PNG.bytes,
        mimeType: ONE_PIXEL_PNG.mimeType,
      };
    });
  const paragraph = document.createElement("p");
  paragraph.innerHTML = 'Image <img src="/picture.png" alt="Chart">';
  document.body.appendChild(paragraph);
  const range = document.createRange();
  range.selectNodeContents(paragraph);
  const saving = app.tooltip.createHighlight({ range });
  await requested.promise;
  return { ...app, saving, showImage: loaded.resolve };
}

it("does not send the image to an account that the page does not know yet", async () => {
  const { errors, saving, second, server, showImage, switchTo } = await setup();

  await switchTo(second);
  showImage();
  await saving;

  await expect
    .poll(() => errors)
    .toContain("Could not save an image in the highlight.");
  expect(await server.storedFiles(second.user.id)).toEqual([]);
  expect(await server.saved(second.user.id)).toEqual([]);
});

it("saves nothing of the highlight for the next account of the page", async () => {
  const app = await setup();
  const { errors, saving, second, server } = app;

  await app.switchTo(second);
  app.globalLogic.acceptAuthenticatedUser(app.secondUser);
  app.showImage();

  await expect(saving).rejects.toThrow("Your account changed.");
  expect(errors).toEqual(["Could not save the highlight."]);
  expect(server.calls).toEqual([]);
  expect(await server.saved(second.user.id)).toEqual([]);
});
