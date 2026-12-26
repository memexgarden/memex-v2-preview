import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  createCompletedChatThread,
  signIn,
  storeLinkedAiAccount,
  test,
} from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { ChatThreadPageObject } from "../../page-objects/chat-thread-page-object.ts";
import { PHONE_VIEWPORT } from "../../page-objects/phone-dashboard-page-object.ts";

/** An account with one finished chat. */
async function setUp({
  app,
  browser,
  screen,
  accounts,
  hasLinkedAiAccount,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
  hasLinkedAiAccount: boolean;
}) {
  const account = await accounts.create();
  const chat = await createCompletedChatThread(account);
  if (hasLinkedAiAccount) await storeLinkedAiAccount(account);
  await signIn(app, browser, account);
  return {
    chat,
    ask: new AskChatPageObject(app, screen, browser),
    thread: new ChatThreadPageObject(screen),
  };
}

describe("a chat opened by its address", () => {
  // On a desktop, the chat asks for the setup only at the first message.
  test(
    "offers the AI setup on a phone screen and reports no failed check",
    { timeout: 180_000 },
    async ({ app, browser, screen, accounts, evidence }) => {
      const { ask, chat, thread } = await setUp({
        app,
        browser,
        screen,
        accounts,
        hasLinkedAiAccount: false,
      });
      await browser.setViewport(PHONE_VIEWPORT);

      await ask.gotoThread(chat.id);

      // The setup can open before the chat behind it shows its messages.
      await expect(
        ask.connectAiDialog.or(thread.failedAiCheckNotice).first(),
      ).toBeVisible({ timeout: 30_000 });
      await evidence.capture("chat-by-address", undefined, { layout: true });
      await expect(ask.connectAiDialog).toBeVisible();
      await expect(thread.failedAiCheckNotice).toBeHidden();
    },
  );

  for (const isPhone of [false, true]) {
    test(`opens another chat from the history on a ${isPhone ? "phone" : "desktop"} screen`, async ({
      app,
      browser,
      screen,
      accounts,
      evidence,
    }) => {
      const { ask, chat } = await setUp({
        app,
        browser,
        screen,
        accounts,
        hasLinkedAiAccount: true,
      });
      if (isPhone) await browser.setViewport(PHONE_VIEWPORT);
      await ask.goto();

      await ask.openHistory();

      await evidence.capture("chat-history", undefined, { layout: true });
      await expect(ask.historyThread(chat.title)).toBeVisible();
      await ask.openHistoryThread(chat.title);
      await expect(ask.sentMessage(chat.question)).toBeVisible();
      await expect.poll(() => ask.openChatSessionId()).toBe(chat.id);
    });
  }
});
