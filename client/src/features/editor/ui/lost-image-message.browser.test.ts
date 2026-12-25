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
    await page.getByRole("button", { name: "Close" }).click();
    await editor.waitFor({ state: "detached" });
    const message = page.getByText(
      "Could not insert the image. Please try again.",
    );
    expect(await message.count()).toBe(0);

    await page.evaluate(() => answerImageId());

    // The trial needs a visible message with nothing above it.
    await message.click({ trial: true });
  },
  MESSAGE_TEST_TIMEOUT_MS,
);
