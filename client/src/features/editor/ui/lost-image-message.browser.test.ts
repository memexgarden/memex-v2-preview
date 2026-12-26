import { expect, test } from "vitest";
import {
  DEVICES,
  MESSAGE_TEST_TIMEOUT_MS,
  openMessagePage,
} from "@/features/in-page-ui/ui/error-box/test-message-page";

declare const answerImageId: () => void;
declare const isImageIdRequested: boolean;

test.each(DEVICES)(
  "shows that a pasted image is lost when the editor closes first at $width px",
  async (device) => {
    const page = await openMessagePage(device);
    await page.getByRole("button", { name: "Open Note editor" }).click();
    const editor = page.locator("[contenteditable=true]");
    await editor.evaluate((element) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File(["image"], "pixel.png", { type: "image/png" }),
      );
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          bubbles: true,
          cancelable: true,
          clipboardData,
        }),
      );
    });
    await page.waitForFunction(() => isImageIdRequested);
    const message = page.getByText(
      "Could not insert the image. Please try again.",
    );
    expect(await message.count()).toBe(0);

    // Tiptap still has the editor at the moment that it leaves the page.
    await editor.evaluate((element) => {
      new MutationObserver((_changes, observer) => {
        if (element.isConnected) return;
        observer.disconnect();
        answerImageId();
      }).observe(document.body, { childList: true, subtree: true });
    });
    await page.getByRole("button", { name: "Close" }).click();

    // The trial needs a visible message with nothing above it.
    await message.click({ trial: true });
  },
  MESSAGE_TEST_TIMEOUT_MS,
);
