// Workflow: saved-screen-states (testing/e2e/black-box-coverage.json).
import { expect } from "e2e";
import { test } from "../../fixtures.ts";
import {
  openSavedScreen,
  type SavedScreenState,
} from "../../mobile/saved-screen-host.ts";
import { SavedScreenPageObject } from "../../page-objects/mobile/saved-screen-page-object.ts";

const shared: SavedScreenState = {
  screenId: "share-1",
  themeVariant: "dark",
  processingRequestId: null,
  saveError: null,
  signInRequired: false,
  saveQueue: { items: [], error: null },
  readerReady: false,
  readerError: null,
  canAnnotate: true,
};

test("the saved screen asks for a sign-in instead of saying Saved, then shows the save", async ({
  app,
  browser,
  screen,
}) => {
  const savedScreen = new SavedScreenPageObject(screen);
  const host = await openSavedScreen(app, browser, shared);
  // Before the app knows better, the screen is optimistic.
  await expect(savedScreen.savedHeading).toBeVisible();

  await host.send({ ...shared, signInRequired: true });
  await expect(savedScreen.signInHeading).toBeVisible();
  await expect(savedScreen.savedHeading).toBeHidden();
  await expect(savedScreen.annotatePageButton).toBeDisabled();
  await savedScreen.signInButton.click();
  await expect.poll(host.calls).toContain("onSignIn");

  await host.send({ ...shared, processingRequestId: "request-1" });
  await expect(savedScreen.savedHeading).toBeVisible();
  await expect(savedScreen.signInHeading).toBeHidden();
});

test("Annotate page opens while the server still processes the saved page", async ({
  app,
  browser,
  screen,
}) => {
  const savedScreen = new SavedScreenPageObject(screen);
  const host = await openSavedScreen(app, browser, {
    ...shared,
    processingRequestId: "request-1",
    readerReady: true,
  });
  // The app answers this call only when the server fetched the page.
  await expect.poll(host.calls).toContain("loadSavedPage");
  await expect(savedScreen.annotatePageButton).toBeEnabled();
  await savedScreen.annotatePageButton.click();
  await expect.poll(host.calls).toContain("onAnnotate");
});

test("a link that could not be sent shows the failure and can be retried", async ({
  app,
  browser,
  screen,
}) => {
  const savedScreen = new SavedScreenPageObject(screen);
  const host = await openSavedScreen(app, browser, {
    ...shared,
    saveError: "Network request failed",
  });
  await expect(savedScreen.failedHeading).toBeVisible();
  await expect(savedScreen.savedHeading).toBeHidden();
  await savedScreen.retrySaveButton.click();
  await expect.poll(host.calls).toContain("onRetrySave");
});
