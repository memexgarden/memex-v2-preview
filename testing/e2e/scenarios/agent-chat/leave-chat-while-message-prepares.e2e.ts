import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { FAKE_OPENROUTER_KEY } from "../../fake-openrouter/key.ts";
import {
  readAiRuns,
  readChatMessages,
  readChatThreads,
  signIn,
  test,
  waitUntilDefaultModelIsReady,
} from "../../fixtures.ts";
import { saveCapturedPage } from "../../fixtures-captured-pages.ts";
import { holdReferenceContexts } from "../../fixtures-routes.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";

const SAVED_PAGE_URL = "https://en.wikipedia.org/wiki/Echidna";
const QUESTION = "What does this animal eat? Answer in one sentence.";

// The background of the web app is a part of the tab, so this closes the chat
// and keeps the tab. The fake OpenRouter of the test backend answers.
describe("leave a chat while Memex prepares the message", () => {
  test(
    "answers the message one time and shows the answer when the chat opens again",
    { timeout: 180_000 },
    async ({ app, browser, screen, accounts }) => {
      const account = await accounts.create();
      const page = await saveCapturedPage(account, SAVED_PAGE_URL);
      await signIn(app, browser, account);
      const settings = new SettingsAiPageObject(app, screen);
      const ask = new AskChatPageObject(app, screen, browser);
      await settings.goto();
      await expect(settings.noLinkedAccountsMessage).toBeVisible();
      await settings.connectApiKey("OpenRouter", FAKE_OPENROUTER_KEY);
      await expect(settings.addProviderDialog).toBeHidden();
      await waitUntilDefaultModelIsReady();
      await ask.goto();
      await ask.addReference(page.title);
      await expect(ask.referenceChip(page.title)).toBeVisible();
      const preparation = await holdReferenceContexts(browser);

      await ask.ask(QUESTION);
      await expect(ask.sentMessage(QUESTION)).toBeVisible();
      await expect.poll(preparation.handled).toBe(1);
      expect(await readAiRuns(account)).toEqual([]);
      await ask.openHistory();
      await ask.historyNewChatButton.click();
      await expect(ask.messageArticles).toHaveCount(0);
      expect(await ask.openChatSessionId()).toBeNull();
      preparation.release();
      await expect.poll(preparation.delivered).toBe(1);

      await expect
        .poll(
          async () => (await readAiRuns(account)).map((run) => run.status),
          { timeout: 60_000 },
        )
        .toEqual(["completed"]);
      const threads = await readChatThreads(account);
      expect(threads).toHaveLength(1);
      const [thread] = threads;
      const conversation = async () =>
        (await readChatMessages(account, thread!.id)).filter((message) =>
          ["user", "assistant"].includes(message.role),
        );
      await expect
        .poll(
          async () => (await conversation()).map((message) => message.role),
          { timeout: 30_000 },
        )
        .toEqual(["user", "assistant"]);
      const [question, answer] = await conversation();
      const [run] = await readAiRuns(account);
      expect(question!.text).toContain(QUESTION);
      expect(answer!.text.trim()).not.toBe("");
      expect([question!.agent_run_id, answer!.agent_run_id]).toEqual([
        run!.id,
        run!.id,
      ]);

      // The history reads its chats only when it opens, so it opens again.
      await ask.messageField.click();
      await expect(ask.historyNewChatButton).toBeHidden();
      await ask.openHistory();
      await ask.openHistoryThread(thread!.title);
      await expect(ask.sentMessage(QUESTION)).toBeVisible();
      await expect(ask.sentMessage(answer!.text.trim())).toBeVisible();
      await expect(ask.messageArticles).toHaveCount(2);
      expect(await ask.openChatSessionId()).toBe(thread!.id);
      expect(await readAiRuns(account)).toHaveLength(1);
    },
  );
});
