import type { Browser, WebApp } from "@e2e-dev/web";
import { describe } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  createCitedPdfChatThread,
  signIn,
  storeLinkedAiAccount,
  test,
} from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

const PDF_PAGES = 183;
const CHAT_TITLE =
  "Summarize the key ideas of this page in a clear and concise bullet list.";

/** A PDF with one finished chat, and the chat history open beside it. */
async function openHistoryBesidePdf({
  app,
  browser,
  screen,
  accounts,
  isPhone,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
  isPhone: boolean;
}) {
  const account = await accounts.create();
  const thread = await createCitedPdfChatThread(account);
  await storeLinkedAiAccount(account);
  await signIn(app, browser, account);
  const viewer = new ViewerPageObject(app, screen, browser);
  const chat = new AskChatPageObject(app, screen, browser);
  if (isPhone) await viewer.openOnPhone(thread.pdfId);
  else await viewer.open(thread.pdfId);
  await expect(viewer.pageCount(PDF_PAGES)).toBeVisible({ timeout: 90_000 });
  if (isPhone) await viewer.shiftTapPhoneFooterAi();
  else
    await viewer.sidebarActionButton("Ask AI").click({ modifiers: ["Shift"] });
  await chat.openHistory();
  const row = chat.sourceHistoryThread(thread.pdfTitle, CHAT_TITLE);
  await expect(row).toBeVisible({ timeout: 20_000 });
  return { chat, row };
}

describe("the chat history beside a PDF", () => {
  for (const isPhone of [false, true]) {
    const where = `on a ${isPhone ? "phone" : "desktop"} screen`;

    test(
      `closes when a chat is picked ${where}`,
      { timeout: 300_000 },
      async ({ app, browser, screen, accounts, evidence }) => {
        const { chat, row } = await openHistoryBesidePdf({
          app,
          browser,
          screen,
          accounts,
          isPhone,
        });

        await row.click();

        await expect(chat.sentMessage(CHAT_TITLE)).toBeVisible();
        await evidence.capture("chat-picked", undefined, { layout: true });
        await expect(chat.historySearchField).toBeHidden();
      },
    );

    test(
      `closes on a press beside it ${where}`,
      { timeout: 300_000 },
      async ({ app, browser, screen, accounts, evidence }) => {
        const { chat } = await openHistoryBesidePdf({
          app,
          browser,
          screen,
          accounts,
          isPhone,
        });

        // On a phone, only the right end of the field is beside the list.
        const field = await chat.messageField.boundingBox();
        if (!field) throw new Error("The message field is not on screen.");
        await browser.mouse.move(
          field.x + field.width - 8,
          field.y + field.height / 2,
        );
        await browser.mouse.down();
        await browser.mouse.up();

        await evidence.capture("pressed-beside", undefined, { layout: true });
        await expect(chat.historySearchField).toBeHidden();
      },
    );
  }
});
