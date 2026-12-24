import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { connectAiProvider } from "../../fixtures-ai-connections.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { PhoneDashboardPageObject } from "../../page-objects/phone-dashboard-page-object.ts";
import { BottomSheetPageObject } from "../../page-objects/bottom-sheet-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { SettingsAiPageObject } from "../../page-objects/settings-ai-page-object.ts";
import { ProviderKeyDialogPageObject } from "../../page-objects/provider-key-dialog-page-object.ts";

const ASK_URL = /\/dashboard\/ask(?:[?#].*)?$/;

test("closing agent setup lets Ask open a new provider selection", async ({
  app,
  browser,
  screen,
  accounts,
  evidence,
}) => {
  await signIn(app, browser, await accounts.create());
  const library = new LibraryPageObject(app, screen);
  await library.goto();
  await library.chooseSearchMode("Ask AI");
  await expect(library.askConnectorGate).toBeVisible();
  await expect(library.agentSetupButton("Claude")).toBeVisible();
  await expect(library.agentSetupButton("ChatGPT")).toBeVisible();
  await expect(library.agentSetupButton("Grok")).toBeVisible();
  await expect(library.agentSetupButton("OpenRouter")).toBeVisible();
  await evidence.capture("provider-selection", library.agentSetup);

  await library.agentSetupButton("Close").click();
  await expect(library.searchModeSelect).toBeVisible();
  await expect(library.agentSetup).toBeHidden();

  await library.chooseSearchMode("Ask AI");
  await expect(library.askConnectorGate).toBeVisible();
  await expect(library.agentSetupButton("Claude")).toBeEnabled();
});

test("Ask offers subscription setup in the phone layout", async ({
  app,
  browser,
  screen,
  accounts,
  evidence,
}) => {
  await signIn(app, browser, await accounts.create());
  const phone = new PhoneDashboardPageObject(app, browser, screen);
  await phone.goto();
  const library = new LibraryPageObject(app, screen);
  await library.chooseSearchMode("Ask AI");
  const sheets = new BottomSheetPageObject(screen);
  const name = "Connect your AI to ask questions";
  await expect(sheets.sheet(name)).toBeVisible();
  await evidence.capture("subscription-selection", sheets.sheet(name));

  await sheets
    .sheet(name)
    .getByRole("button", { name: "OpenRouter", exact: true })
    .click();
  const openRouterKey = new ProviderKeyDialogPageObject(screen, "OpenRouter");
  await expect(sheets.sheet(name)).toBeHidden();
  await expect(openRouterKey.keyField).toBeFocused();
  await evidence.capture("openrouter-key", openRouterKey.dialog);
});

test("OpenRouter in agent setup asks for a key", async ({
  app,
  browser,
  screen,
  accounts,
  evidence,
}) => {
  await signIn(app, browser, await accounts.create());
  const library = new LibraryPageObject(app, screen);
  const openRouterKey = new ProviderKeyDialogPageObject(screen, "OpenRouter");
  await library.goto();
  await library.chooseSearchMode("Ask AI");

  await library.agentSetupButton("OpenRouter").click();

  await expect(library.agentSetup).toBeHidden();
  await expect(openRouterKey.keyField).toBeFocused();
  await evidence.capture("openrouter-key", openRouterKey.dialog);
});

test("Ask opens Memex's own chat with the search when OpenRouter is connected", async ({
  app,
  browser,
  screen,
  accounts,
}) => {
  const account = await accounts.create();
  await connectAiProvider(account, "openrouter");
  await signIn(app, browser, account);
  const library = new LibraryPageObject(app, screen);
  const ask = new AskChatPageObject(app, screen, browser);
  await library.goto();
  await library.search("cryptobiosis");

  await library.chooseSearchMode("Ask AI");

  await expect(browser).toHaveURL(ASK_URL);
  await expect(ask.messageField).toContainText("cryptobiosis");
  await expect(library.agentSetup).toBeHidden();
});

test("OpenRouter as the Ask button provider goes before another connected AI", async ({
  app,
  browser,
  screen,
  accounts,
  evidence,
}) => {
  const account = await accounts.create();
  await connectAiProvider(account, "openrouter");
  await signIn(app, browser, account);
  const settings = new SettingsAiPageObject(app, screen);
  const library = new LibraryPageObject(app, screen);
  await settings.goto();
  await settings.askButtonProviderSelect.click();
  await evidence.capture("ask-default-options", settings.askButtonOptions);
  await settings.askButtonOption("OpenRouter").click();
  await expect(settings.askButtonProviderSelect).toContainText("OpenRouter");
  // Later, because Settings asks Claude for its models and waits for them.
  await connectAiProvider(account, "claude");

  await library.goto();
  await library.chooseSearchMode("Ask AI");

  await expect(browser).toHaveURL(ASK_URL);
  await expect(library.agentSetup).toBeHidden();
});
