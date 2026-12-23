import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import {
  providerApiKey,
  readChatThreads,
  savePages,
  signIn,
  test,
} from "../../fixtures.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";

// A real public page; its title comes from the saved live page.
const TARDIGRADE = "https://en.wikipedia.org/wiki/Tardigrade";

// On a desktop dashboard "Add to AI" hands the item to an outside agent
// (search-container logic addContentIdsToAi). It goes to Memex's own Ask
// composer on the phone dashboard (mobile-web scenarios) and when the user
// picks OpenRouter in the setup (dashboard/external-agent-handoff.e2e.ts).
describe("add a search result to AI on the desktop dashboard", () => {
  test("offers to set up an outside agent, even with Ask connected", async ({
    app,
    browser,
    screen,
    accounts,
  }) => {
    const account = await accounts.create();
    const [tardigrade] = await savePages(account, [TARDIGRADE]);
    await signIn(app, browser, account);
    const settings = new SettingsAiPageObject(app, screen);
    const library = new LibraryPageObject(app, screen);
    const ask = new AskChatPageObject(app, screen, browser);
    await settings.goto();
    await settings.connectApiKey("OpenRouter", providerApiKey("openrouter"));
    await expect(settings.addProviderDialog).toBeHidden();
    await library.goto();
    await expect(library.card(tardigrade!.title!)).toBeVisible();

    await library.chooseCardAction(tardigrade!.title!, "Add to AI");

    await expect(ask.askSetupDialog).toBeVisible();
    await expect(ask.referenceChips).toHaveCount(0);
    expect(await readChatThreads(account)).toEqual([]);
  });
});
