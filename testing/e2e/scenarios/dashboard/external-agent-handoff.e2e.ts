import { expect } from "e2e";
import { signIn, test } from "../../fixtures.ts";
import { PhoneDashboardPageObject } from "../../page-objects/phone-dashboard-page-object.ts";
import { BottomSheetPageObject } from "../../page-objects/bottom-sheet-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";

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
});
