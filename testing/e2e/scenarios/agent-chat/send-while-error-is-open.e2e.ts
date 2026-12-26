import { fileURLToPath } from "node:url";
import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { FAKE_OPENROUTER_KEY } from "../../fake-openrouter/key.ts";
import {
  readChatMessages,
  readChatThreads,
  signIn,
  test,
} from "../../fixtures.ts";
import { AddContentPageObject } from "../../page-objects/add-content-page-object.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";

const MARKDOWN_FILE = fileURLToPath(
  new URL("../../files/README.md", import.meta.url),
);
const REFUSED_FILE_MESSAGE = "Drop a PDF, PNG, JPEG, GIF, WebP, or SVG file.";
const QUESTION = "Reply with one short sentence about the colour of the sky.";

describe("send a chat message while an error message is open", () => {
  test(
    "the first Enter sends the message and closes the error message",
    { timeout: 300_000 },
    async ({ app, browser, screen, accounts }) => {
      const account = await accounts.create();
      await signIn(app, browser, account);
      // Prerequisite, not under test here: the user's AI account.
      const settings = new SettingsAiPageObject(app, screen);
      await settings.goto();
      await expect(settings.noLinkedAccountsMessage).toBeVisible();
      await settings.connectApiKey("OpenRouter", FAKE_OPENROUTER_KEY);
      await expect(settings.addProviderDialog).toBeHidden();
      const ask = new AskChatPageObject(app, screen, browser);
      const addContent = new AddContentPageObject(app, screen);
      await ask.goto();
      await expect(ask.messageField).toBeVisible();
      await ask.waitForModel();

      // The app refuses this file, and its error message stays open.
      await addContent.uploadFiles([MARKDOWN_FILE]);
      await expect(addContent.uploadError(REFUSED_FILE_MESSAGE)).toBeVisible();
      await ask.typeMessage(QUESTION);
      await expect(addContent.uploadError(REFUSED_FILE_MESSAGE)).toBeVisible();
      expect(await readChatThreads(account)).toEqual([]);

      await ask.messageField.press("Enter");

      await expect(ask.sentMessage(QUESTION)).toBeVisible();
      await expect(addContent.uploadError(REFUSED_FILE_MESSAGE)).toBeHidden();
      await ask.waitForFinishedAnswers(1);
      const threadId = await ask.openChatSessionId();
      expect(threadId).toBeTruthy();
      await expect
        .poll(
          async () =>
            (await readChatMessages(account, threadId!))
              .filter((message) => message.role === "user")
              .map((message) => message.text),
          { timeout: 30_000 },
        )
        .toEqual([QUESTION]);
    },
  );
});
