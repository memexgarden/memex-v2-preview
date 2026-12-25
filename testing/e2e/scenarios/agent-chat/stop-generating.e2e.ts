import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { FAKE_OPENROUTER_KEY } from "../../fake-openrouter/key.ts";
import { readAiRuns, readChatMessages, signIn, test } from "../../fixtures.ts";
import { holdFirstStop } from "../../fixtures-routes.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";

// The fake OpenRouter streams a long essay, which keeps the run busy long enough to stop it.
const LONG_QUESTION =
  "Write a 1500-word essay about the life cycle of tardigrades, with headings.";

describe("stop an answer while it is generated", () => {
  test(
    "stops the run, keeps the chat usable, and stores the run as stopped",
    { timeout: 300_000 },
    async ({ app, browser, screen, accounts }) => {
      const account = await accounts.create();
      await signIn(app, browser, account);
      const settings = new SettingsAiPageObject(app, screen);
      const ask = new AskChatPageObject(app, screen, browser);
      await settings.goto();
      // Settings has finished loading the (still empty) account list.
      await expect(settings.noLinkedAccountsMessage).toBeVisible();
      await settings.connectApiKey("OpenRouter", FAKE_OPENROUTER_KEY);
      await expect(settings.addProviderDialog).toBeHidden();
      await ask.goto();

      await ask.ask(LONG_QUESTION);
      await expect(ask.stopButton).toBeVisible();
      await ask.stopButton.click();

      await expect(ask.stopButton).toBeHidden({ timeout: 30_000 });
      await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible();
      // The composer takes a new message again.
      await ask.typeMessage("Thanks");
      await expect(ask.sendButton).toBeEnabled();
      const threadId = await ask.openChatSessionId();
      expect(threadId).toBeTruthy();
      // Persisted: one run, ended as cancelled, not completed.
      await expect
        .poll(
          async () => (await readAiRuns(account)).map((run) => run.status),
          {
            timeout: 30_000,
          },
        )
        .toEqual(["cancelled"]);
      const messages = (await readChatMessages(account, threadId!)).filter(
        (message) => ["user", "assistant"].includes(message.role),
      );
      expect(messages[0]).toMatchObject({
        role: "user",
        text: LONG_QUESTION,
      });
      expect(
        messages.filter((message) => message.role === "assistant").length,
      ).toBeLessThanOrEqual(1);
      // A reload shows the same chat and starts nothing new.
      await browser.reload();
      await expect(ask.sentMessage(LONG_QUESTION)).toBeVisible();
      await expect(ask.stopButton).toBeHidden();
      expect(await readAiRuns(account)).toHaveLength(1);
    },
  );

  test(
    "asks the server again when the first stop gets no answer",
    { timeout: 300_000 },
    async ({ app, browser, screen, accounts }) => {
      const account = await accounts.create();
      await signIn(app, browser, account);
      const settings = new SettingsAiPageObject(app, screen);
      const ask = new AskChatPageObject(app, screen, browser);
      await settings.goto();
      await expect(settings.noLinkedAccountsMessage).toBeVisible();
      await settings.connectApiKey("OpenRouter", FAKE_OPENROUTER_KEY);
      await expect(settings.addProviderDialog).toBeHidden();
      await ask.goto();
      const stops = await holdFirstStop(browser);

      await ask.ask(LONG_QUESTION);
      await expect
        .poll(async () => (await readAiRuns(account)).map((run) => run.status))
        .toEqual(["running"]);
      await ask.stopButton.click();
      await expect(ask.stopButton).toBeDisabled();
      await expect.poll(stops.sent).toBe(1);

      // The button waits 10 seconds for the answer.
      await expect(ask.stopButton).toBeEnabled({ timeout: 15_000 });
      await ask.stopButton.click();
      await expect(ask.stopButton).toBeHidden({ timeout: 10_000 });
      expect(stops.sent()).toBe(2);
      await expect
        .poll(
          async () => (await readAiRuns(account)).map((run) => run.status),
          { timeout: 30_000 },
        )
        .toEqual(["cancelled"]);

      // The first request reaches the server after the end and changes nothing.
      // The server accepts it only while the process of the run closes.
      stops.release();
      await expect.poll(() => stops.answers().length).toBe(2);
      expect(stops.answers()[0]).toBe(202);
      expect((await readAiRuns(account)).map((run) => run.status)).toEqual([
        "cancelled",
      ]);
      await ask.typeMessage("Thanks");
      await expect(ask.sendButton).toBeEnabled();
      // The only message is that the reply stopped.
      await expect(ask.errorAlert).toHaveText(
        "Response interrupted Response stopped",
      );
    },
  );
});
