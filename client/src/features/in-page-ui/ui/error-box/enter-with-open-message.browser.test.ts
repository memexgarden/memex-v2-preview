import { expect, test } from "vitest";
import {
  DEVICES,
  MESSAGE_TEST_TIMEOUT_MS,
  openMessagePage,
} from "./test-message-page";

declare const showMessage: (message: string) => void;

const FAILURE = "Could not delete the page.";

async function setup(device: (typeof DEVICES)[number]) {
  const page = await openMessagePage(device);
  await page.getByRole("button", { name: "Open Note editor" }).click();
  const editor = page.locator("[contenteditable=true]");
  await editor.click();
  await page.keyboard.type("First");
  await page.evaluate((text) => showMessage(text), FAILURE);
  const message = page.getByText(FAILURE, { exact: true });
  await message.waitFor();
  return { page, editor, message };
}

test.each(DEVICES)(
  "writes a new line with the Enter that closes the message at $width px",
  async (device) => {
    const { page, editor, message } = await setup(device);

    await page.keyboard.press("Enter");
    await page.keyboard.type("Second");

    await message.waitFor({ state: "detached", timeout: 2_000 });
    expect(await editor.locator("p").allInnerTexts()).toEqual([
      "First",
      "Second",
    ]);
  },
  MESSAGE_TEST_TIMEOUT_MS,
);

test.each(DEVICES)(
  "opens support with Enter on the button of the message at $width px",
  async (device) => {
    const { page } = await setup(device);
    await page.getByRole("button", { name: "Chat with Support" }).focus();

    const support = page.waitForEvent("popup");
    await page.keyboard.press("Enter");

    await support;
  },
  MESSAGE_TEST_TIMEOUT_MS,
);

test.each(DEVICES)(
  "closes only the message with Escape at $width px",
  async (device) => {
    const { page, editor, message } = await setup(device);

    await page.keyboard.press("Escape");

    await message.waitFor({ state: "detached", timeout: 2_000 });
    expect(await editor.innerText()).toBe("First");
  },
  MESSAGE_TEST_TIMEOUT_MS,
);
