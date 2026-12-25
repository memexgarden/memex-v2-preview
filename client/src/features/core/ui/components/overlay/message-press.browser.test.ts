import type { Page } from "playwright";
import { expect, test } from "vitest";
import {
  DEVICES,
  MESSAGE_TEST_TIMEOUT_MS,
  openMessagePage,
} from "@/features/in-page-ui/ui/error-box/test-message-page";

const OVERLAYS = DEVICES.flatMap((device) => [
  { ...device, role: "dialog" as const, name: "Rename view" },
  { ...device, role: "alertdialog" as const, name: "Delete view" },
]);

declare const showMessage: (message: string) => void;

/** An open overlay with a message above it. */
async function setup(options: (typeof OVERLAYS)[number]) {
  const page = await openMessagePage(options);
  await page.getByRole("button", { name: `Open ${options.name}` }).click();
  const overlay = page.getByRole(options.role, { name: options.name });
  await overlay.waitFor();
  await page.evaluate(() => showMessage("The image is lost."));
  const message = page.getByText("The image is lost.");
  await message.click({ trial: true });
  return { page, overlay, message };
}

/** Lets a close that a press started reach the page. */
const settle = (page: Page) => page.waitForTimeout(600);

test.each(OVERLAYS)(
  "keeps the $role open when the message is pressed at $width px",
  async (options) => {
    const { page, overlay, message } = await setup(options);

    await message.click();
    await settle(page);

    expect(await overlay.isVisible()).toBe(true);
    const support = page.waitForEvent("popup");
    await page.getByRole("button", { name: "Chat with Support" }).click();
    await support;
    await settle(page);
    expect(await overlay.isVisible()).toBe(true);
  },
  MESSAGE_TEST_TIMEOUT_MS,
);

test.each(OVERLAYS)(
  "keeps the $role open when the message is swiped away at $width px",
  async (options) => {
    const { page, overlay, message } = await setup(options);
    const box = (await message.boundingBox())!;
    // At the top of a phone the message leaves upwards. That swipe starts below
    // the icon, so that it has enough way.
    const [x, y] = options.isPhone
      ? [box.x - 8, box.y + 45]
      : [box.x + box.width / 2, box.y + box.height / 2];
    const [toX, toY] = options.isPhone ? [x, 2] : [x + 150, y];

    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(toX, toY, { steps: 10 });
    await page.mouse.up();

    // Without the swipe the message stays for 5 seconds.
    await message.waitFor({ state: "detached", timeout: 2_000 });
    await settle(page);
    expect(await overlay.isVisible()).toBe(true);
  },
  MESSAGE_TEST_TIMEOUT_MS,
);

test.each(OVERLAYS)(
  "closes the $role when the page beside it and the message is pressed at $width px",
  async (options) => {
    const { page, overlay, message } = await setup(options);

    await page.mouse.click(8, 300);

    await overlay.waitFor({ state: "detached" });
    expect(await message.isVisible()).toBe(true);
  },
  MESSAGE_TEST_TIMEOUT_MS,
);
