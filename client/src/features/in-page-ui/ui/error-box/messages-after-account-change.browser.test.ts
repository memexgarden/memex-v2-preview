import { expect, test } from "vitest";
import {
  DEVICES,
  MESSAGE_TEST_TIMEOUT_MS,
  openMessagePage,
} from "./test-message-page";

declare const showMessage: (message: string) => void;
declare const showNotice: (title: string) => void;
declare const setAccount: (id: string | null) => void;

const FAILURE = "Could not delete the page.";
const NOTICE = "ChatGPT is disconnected";
const STORED_NOTE =
  "There was an issue saving your note. We saved it to local storage so you can retry";

const CHANGES = DEVICES.flatMap((device) => [
  { ...device, change: "another account signs in", nextId: "second" },
  { ...device, change: "the account signs out", nextId: null },
]);

test.each(CHANGES)(
  "closes every message when $change at $width px",
  async ({ nextId, ...device }) => {
    const page = await openMessagePage(device);
    const message = (text: string) => page.getByText(text, { exact: true });
    await page.evaluate(
      ([failure, notice, storedNote]) => {
        setAccount("first");
        showMessage(failure);
        showNotice(notice);
        showMessage(storedNote);
      },
      [FAILURE, NOTICE, STORED_NOTE] as const,
    );
    for (const text of [FAILURE, NOTICE, STORED_NOTE])
      await message(text).waitFor();

    // The profile of the same account loads again.
    await page.evaluate(() => setAccount("first"));
    await page.waitForTimeout(600);
    expect(await message(FAILURE).count()).toBe(1);

    await page.evaluate((id) => setAccount(id), nextId);
    for (const text of [FAILURE, NOTICE, STORED_NOTE])
      await message(text).waitFor({ state: "detached" });
  },
  MESSAGE_TEST_TIMEOUT_MS,
);
