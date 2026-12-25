import { expect, test } from "vitest";
import {
  DEVICES,
  MESSAGE_TEST_TIMEOUT_MS,
  openMessagePage,
} from "./test-message-page";

declare const showMessage: (
  message: string,
  options?: { staysAfterAccountChange: true },
) => void;
declare const showNotice: (title: string) => void;
declare const setAccount: (id: string | null) => void;

const FAILURE = "Could not delete the page.";
const NOTICE = "ChatGPT is disconnected";
const KEPT_NOTE = "The note is stored on this device.";

const CHANGES = DEVICES.flatMap((device) => [
  { ...device, change: "another account signs in", nextId: "second" },
  { ...device, change: "the account signs out", nextId: null },
]);

test.each(CHANGES)(
  "keeps only the message about a stored note when $change at $width px",
  async ({ nextId, ...device }) => {
    const page = await openMessagePage(device);
    const message = (text: string) => page.getByText(text, { exact: true });
    await page.evaluate(
      ([failure, notice, keptNote]) => {
        setAccount("first");
        showMessage(failure);
        showNotice(notice);
        showMessage(keptNote, { staysAfterAccountChange: true });
      },
      [FAILURE, NOTICE, KEPT_NOTE] as const,
    );
    for (const text of [FAILURE, NOTICE, KEPT_NOTE])
      await message(text).waitFor();

    // The profile of the same account loads again.
    await page.evaluate(() => setAccount("first"));
    await page.waitForTimeout(600);
    expect(await message(FAILURE).count()).toBe(1);

    await page.evaluate((id) => setAccount(id), nextId);
    await message(FAILURE).waitFor({ state: "detached" });
    await message(NOTICE).waitFor({ state: "detached" });
    // The closing copy leaves, and the message stays.
    await page.waitForTimeout(600);
    expect(await message(KEPT_NOTE).count()).toBe(1);
  },
  MESSAGE_TEST_TIMEOUT_MS,
);
