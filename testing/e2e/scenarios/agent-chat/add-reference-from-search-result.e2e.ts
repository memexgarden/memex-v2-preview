import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { readChatThreads, savePages, signIn, test } from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

// A real public page; its title comes from the saved live page.
const TARDIGRADE = "https://en.wikipedia.org/wiki/Tardigrade";

// On a desktop dashboard "Add to AI" follows the Ask button setting, else the
// connected provider, and asks only when there is neither. The routes with a
// connected provider are in search-external-agent.unit.test.ts, because a
// connection needs a live check of its key.
describe("add a search result to AI on the desktop dashboard", () => {
  test("offers the AI setup, with OpenRouter, when no AI is connected", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    const [tardigrade] = await savePages(account, [TARDIGRADE]);
    await signIn(app, browser, account);
    const library = new LibraryPageObject(app, screen);
    const ask = new AskChatPageObject(app, screen, browser);
    await library.goto();
    await expect(library.card(tardigrade!.title!)).toBeVisible();

    await library.chooseCardAction(tardigrade!.title!, "Add to AI");

    await expect(ask.askSetupDialog).toBeVisible();
    await expect(library.agentSetupButton("OpenRouter")).toBeVisible();
    await expect(ask.referenceChips).toHaveCount(0);
    expect(await readChatThreads(account)).toEqual([]);
  });
});
