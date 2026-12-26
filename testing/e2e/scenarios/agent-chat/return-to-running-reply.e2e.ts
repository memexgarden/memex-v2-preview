import type { Browser, WebApp } from "@e2e-dev/web";
import { describe } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import { FAKE_OPENROUTER_KEY } from "../../fake-openrouter/key.ts";
import {
  holdRunReads,
  readAiRuns,
  readAiRunUserMessages,
  readChatThread,
  signIn,
  type TestAccount,
  test,
  waitUntilDefaultModelIsReady,
} from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";

// The fake OpenRouter streams an essay for 25 seconds, part by part.
const LONG_QUESTION =
  "Write a 1500-word essay about the life cycle of tardigrades, with headings.";
const FIRST_PART = "Part 1";
const LAST_WORDS = "End of the essay.";
const FOLLOW_UP_START = "In one sentence, how big ";
const FOLLOW_UP_END = "is an adult tardigrade?";
const STOPPED = "Response stopped";

/** Asks for an essay and waits until its first part is on the screen. */
async function startEssay(
  app: WebApp,
  browser: Browser,
  screen: Screen,
  account: TestAccount,
) {
  await signIn(app, browser, account);
  const settings = new SettingsAiPageObject(app, screen);
  const ask = new AskChatPageObject(app, screen, browser);
  await settings.goto();
  // Settings has finished loading the (still empty) account list.
  await expect(settings.noLinkedAccountsMessage).toBeVisible();
  await settings.connectApiKey("OpenRouter", FAKE_OPENROUTER_KEY);
  await expect(settings.addProviderDialog).toBeHidden();
  await waitUntilDefaultModelIsReady();
  await ask.goto();
  await ask.ask(LONG_QUESTION);
  await expect(ask.sentMessage(FIRST_PART)).toBeVisible({ timeout: 60_000 });
  const threadId = await ask.openChatSessionId();
  expect(threadId).toBeTruthy();
  return { ask, threadId: threadId! };
}

const runStatuses = async (account: TestAccount) =>
  (await readAiRuns(account)).map((run) => run.status);

describe("return to a chat while its reply still runs", () => {
  test(
    "shows the reply live, keeps the typing of the user and takes a message",
    { timeout: 300_000 },
    async ({ app, browser, screen, accounts }) => {
      const account = await accounts.create();
      const { ask, threadId } = await startEssay(app, browser, screen, account);
      const title = (await readChatThread(account, threadId))!.title;
      await ask.openHistory();
      await ask.historyNewChatButton.click();
      await expect(ask.messageArticles).toHaveCount(0);
      const runRead = await holdRunReads(browser);

      await ask.openHistoryThread(title);
      await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible();
      await expect.poll(runRead.handled).toBe(1);
      await ask.typeMessage(FOLLOW_UP_START);
      runRead.release();

      await expect(ask.sentMessage(FIRST_PART)).toBeVisible();
      await expect(ask.steerButton).toBeVisible();
      // The user goes on to type: no new click into the field.
      await expect(ask.messageField).toBeFocused();
      await browser.keyboard.type(FOLLOW_UP_END);
      await expect(ask.messageField).toHaveText(
        FOLLOW_UP_START + FOLLOW_UP_END,
      );
      await ask.steerButton.click();

      await expect(
        ask.steeredMessage(FOLLOW_UP_START + FOLLOW_UP_END),
      ).toBeVisible();
      await expect(ask.stopButton).toBeVisible();
      await ask.waitForFinishedAnswers(1);
      await expect(ask.sentMessage(LAST_WORDS)).toBeVisible();
      await expect(ask.messageArticles).toHaveCount(2);
      // Persisted: one run took the message and completed.
      await expect
        .poll(() => runStatuses(account), { timeout: 30_000 })
        .toEqual(["completed"]);
      const [run] = await readAiRuns(account);
      const steered = (await readAiRunUserMessages(account, run!.id)).filter(
        (message) => message.messageId.includes(":steer:"),
      );
      expect(steered.map((message) => message.text)).toEqual([
        FOLLOW_UP_START + FOLLOW_UP_END,
      ]);
    },
  );

  test(
    "shows the reply in a second tab, and its stop in both tabs",
    { timeout: 300_000 },
    async ({ app, browser, screen, accounts }) => {
      const account = await accounts.create();
      const { ask, threadId } = await startEssay(app, browser, screen, account);
      const [firstTab] = browser.tabs();
      const secondTab = await browser.newTab();

      await ask.gotoThread(threadId);
      await expect(ask.sentMessage(FIRST_PART)).toBeVisible();
      await ask.stopButton.click();

      await expect(ask.sentMessage(STOPPED)).toBeVisible();
      await expect(ask.stopButton).toBeHidden();
      await firstTab!.activate();
      await expect(ask.sentMessage(STOPPED)).toBeVisible();
      await expect(ask.sentMessage(FIRST_PART)).toBeVisible();
      await expect(ask.stopButton).toBeHidden();
      await secondTab.close();
      // Persisted: one run, ended as cancelled.
      await expect
        .poll(() => runStatuses(account), { timeout: 30_000 })
        .toEqual(["cancelled"]);
    },
  );
});
