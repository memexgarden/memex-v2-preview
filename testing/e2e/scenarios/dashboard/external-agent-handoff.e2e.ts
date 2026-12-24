import { expect } from "e2e";
import { readUserSettings, serviceRows, signIn, test } from "../../fixtures.ts";
import { saveCapturedPagesFromTwoDomains } from "../../fixtures-captured-pages.ts";
import { RECORDED_OPENROUTER_KEY } from "../../fixtures-provider-replay.ts";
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

test("OpenRouter in agent setup connects a key and asks in Memex's own chat", async ({
  app,
  browser,
  screen,
  accounts,
  evidence,
}) => {
  const account = await accounts.create();
  await signIn(app, browser, account);
  const library = new LibraryPageObject(app, screen);
  const ask = new AskChatPageObject(app, screen, browser);
  const openRouterKey = new ProviderKeyDialogPageObject(screen, "OpenRouter");
  await library.goto();
  await library.search("cryptobiosis");
  await library.chooseSearchMode("Ask AI");

  await library.agentSetupButton("OpenRouter").click();

  await expect(library.agentSetup).toBeHidden();
  await expect(openRouterKey.keyField).toBeFocused();
  await evidence.capture("openrouter-key", openRouterKey.dialog);
  await openRouterKey.saveKey(RECORDED_OPENROUTER_KEY);

  await expect(openRouterKey.dialog).toBeHidden({ timeout: 30_000 });
  await expect(browser).toHaveURL(ASK_URL);
  await expect(ask.messageField).toContainText("cryptobiosis");
  await expect(ask.modelSelectorButton).toBeVisible();
  expect(
    await serviceRows("ai_runtime_connections", {
      user_id: `eq.${account.id}`,
      select: "provider,auth_mode,status",
    }),
  ).toEqual([
    { provider: "openrouter", auth_mode: "api_key", status: "connected" },
  ]);

  // With the key connected, Ask opens the chat without the setup.
  await library.goto();
  await library.chooseSearchMode("Ask AI");
  await expect(browser).toHaveURL(ASK_URL);
  await expect(ask.messageField).toBeVisible();
  await expect(library.agentSetup).toBeHidden();
});

test("OpenRouter in agent setup adds the item of Add to AI to Memex's own chat", async ({
  app,
  browser,
  screen,
  accounts,
  evidence,
}) => {
  const account = await accounts.create();
  const [page] = await saveCapturedPagesFromTwoDomains(account);
  await signIn(app, browser, account);
  const library = new LibraryPageObject(app, screen);
  const ask = new AskChatPageObject(app, screen, browser);
  const openRouterKey = new ProviderKeyDialogPageObject(screen, "OpenRouter");
  await library.goto();
  await expect(library.card(page!.title!)).toBeVisible();
  await library.chooseCardAction(page!.title!, "Add to AI");

  await library.agentSetupButton("OpenRouter").click();
  await openRouterKey.saveKey(RECORDED_OPENROUTER_KEY);

  await expect(browser).toHaveURL(ASK_URL, { timeout: 30_000 });
  await expect(ask.referenceChips).toHaveCount(1);

  // The choice is the default from now on, also after a reload.
  await expect
    .poll(
      async () =>
        (await readUserSettings(account)).aiChat?.externalAgentLaunchPreference,
    )
    .toEqual({ provider: "openrouter", destination: "web" });
  const settings = new SettingsAiPageObject(app, screen);
  await settings.goto();
  await expect(settings.askButtonProviderSelect).toContainText("OpenRouter");
  await evidence.capture("ask-default", settings.askButtonProviderSelect);
});
