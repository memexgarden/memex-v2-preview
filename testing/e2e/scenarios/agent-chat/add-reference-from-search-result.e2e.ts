import { describe } from "@e2e-dev/web";
import { expect } from "e2e";
import { readChatThreads, savePages, signIn, test } from "../../fixtures.ts";
import { RECORDED_OPENROUTER_KEY } from "../../fixtures-provider-replay.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";

// A real public page; its title comes from the saved live page.
const TARDIGRADE = "https://en.wikipedia.org/wiki/Tardigrade";

// On a desktop dashboard "Add to AI" follows the Ask button setting, else the
// connected provider (search-container logic resolveAgentTarget). OpenRouter
// has no app of its own, so the item goes to Memex's own Ask composer. The
// agent setup without a provider is in dashboard/external-agent-handoff.e2e.ts.
describe("add a search result to AI on the desktop dashboard", () => {
  test("adds the item to Memex's chat without asking when OpenRouter is connected", async ({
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
    await settings.connectApiKey("OpenRouter", RECORDED_OPENROUTER_KEY);
    await expect(settings.addProviderDialog).toBeHidden();
    await library.goto();
    await expect(library.card(tardigrade!.title!)).toBeVisible();

    await library.chooseCardAction(tardigrade!.title!, "Add to AI");

    await expect(browser).toHaveURL(/\/dashboard\/ask(?:[?#].*)?$/);
    await expect(ask.referenceChips).toHaveCount(1);
    await expect(ask.askSetupDialog).toBeHidden();
    expect(await readChatThreads(account)).toEqual([]);
  });
});
