import { beforeEach, describe, test } from "@e2e-dev/web";
import type { Browser, WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  goOffline,
  goOnline,
  holdFailedErrorDismissal,
  resetApp,
  signInAsOwner,
} from "../fixtures.ts";
import { AppShellPageObject } from "../page-objects/app-shell-page-object.ts";
import { ErrorHistoryPageObject } from "../page-objects/error-history-page-object.ts";
import { NotesPageObject } from "../page-objects/notes-page-object.ts";

beforeEach(async ({ app, browser }) => {
  await resetApp(app, browser);
  await signInAsOwner(app, browser);
});

async function failRequestOffline({
  app,
  browser,
  screen,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
}): Promise<void> {
  const notes = new NotesPageObject(app, screen);
  const errors = new ErrorHistoryPageObject(screen);
  await notes.goto();
  await notes.addNote("Offline example");
  // The edit page loads the newest version of its note each time it opens,
  // and that request fails offline.
  await goOffline(browser);
  await notes.editNote("Offline example");
  await errors.toast.waitFor();
  await goOnline(browser);
}

test("shows a failed request in a toast, and keeps its dismissal in the history", async ({
  app,
  browser,
  screen,
}) => {
  const errors = new ErrorHistoryPageObject(screen);
  const notes = new NotesPageObject(app, screen);
  await failRequestOffline({ app, browser, screen });
  await expect(errors.toast).toHaveCount(1);
  await expect(errors.openCount).toHaveText("1");
  await errors.open();
  await expect(errors.rows).toHaveCount(1);
  await errors.openDetails();
  await expect(errors.details).toContainText("GET");
  await expect(errors.details).toContainText("stack");
  await errors.dismissFirst();
  await expect(errors.empty).toBeVisible();
  await expect(errors.empty).toBeFocused();
  await errors.filter("state", "Dismissed");
  await expect(errors.rows).toHaveCount(1);
  await expect(errors.dismissedBadge).toBeVisible();
  await errors.close();
  await expect(errors.openCount).toHaveCount(0);
  await notes.goto();
  await browser.reload();
  await errors.open();
  await errors.filter("state", "Dismissed");
  await expect(errors.rows).toHaveCount(1);
});

test("resolves an offline failure after a later save works, and removes the count", async ({
  app,
  browser,
  screen,
}) => {
  const errors = new ErrorHistoryPageObject(screen);
  const notes = new NotesPageObject(app, screen);
  await notes.goto();
  await notes.addNote("Error recovery", "A note that can be saved again.");
  await notes.editNote("Error recovery");
  await expect(notes.editHeading).toBeVisible();
  await goOffline(browser);
  await notes.saveNote("Changed offline");
  await expect(notes.saveError).toContainText("No connection");
  await expect(notes.saveFailureToast).toHaveCount(1);
  await expect(errors.openCount).toHaveText("1");
  await goOnline(browser);
  await notes.saveNote("Changed online");
  await expect(notes.heading).toBeVisible();
  await expect(errors.openCount).toHaveCount(0);
  await errors.open();
  await expect(errors.empty).toBeVisible();
  await errors.filter("state", "Resolved");
  await expect(errors.rows).toHaveCount(1);
  await expect(errors.resolvedBadge).toBeVisible();
  await errors.close();
  await browser.reload();
  await errors.open();
  await errors.filter("state", "Resolved");
  await expect(errors.rows).toHaveCount(1);
});

for (const position of [0, 1]) {
  test(`moves the focus to the ${position === 0 ? "next" : "previous"} row after a dismissal`, async ({
    app,
    browser,
    screen,
  }) => {
    const errors = new ErrorHistoryPageObject(screen);
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await notes.addNote("Focus example");
    await notes.addNote("Second example");
    await notes.editNote("Focus example");
    await expect(notes.editHeading).toBeVisible();
    await goOffline(browser);
    await notes.saveNote("Failed save");
    await expect(notes.saveError).toContainText("No connection");
    // The edit page loads its note each time it opens, so this load fails.
    await notes.openNotesList();
    await notes.editNote("Second example");
    await expect(errors.openCount).toHaveText("2");
    await goOnline(browser);
    await errors.open();
    await expect(errors.rows).toHaveCount(2);
    await errors.dismissAt(position);
    await expect(errors.rows).toHaveCount(1);
    await errors.waitForHistorySaved();
    await expect(errors.dismissButton(0)).toBeFocused();
    await errors.dismissFirst();
    await expect(errors.empty).toBeFocused();
  });
}

test("gives the focus back after a failed dismissal, and announces each failure", async ({
  app,
  browser,
  screen,
}) => {
  const errors = new ErrorHistoryPageObject(screen);
  await failRequestOffline({ app, browser, screen });
  await errors.open();
  await expect(errors.rows).toHaveCount(1);
  for (let attempt = 0; attempt < 2; attempt++) {
    const release = await holdFailedErrorDismissal(browser);
    await errors.dismissFirst();
    await expect(errors.dismissalStatus).toHaveText(
      "Dismissed The request did not complete",
    );
    await expect(errors.empty).toBeFocused();
    release();
    await expect(errors.dismissButton(0)).toBeFocused();
    await expect(errors.dismissalStatus).toHaveText("");
  }
});

test("keeps the focus in a list that still has rows with All states selected", async ({
  app,
  browser,
  screen,
}) => {
  const errors = new ErrorHistoryPageObject(screen);
  await failRequestOffline({ app, browser, screen });
  await errors.open();
  await errors.filter("state", "All states");
  await errors.dismissFirst();
  await expect(errors.rows).toHaveCount(1);
  await expect(errors.debugButton).toBeFocused();
});

test("keeps the focus on the filter that the user chose after a failed dismissal", async ({
  app,
  browser,
  screen,
}) => {
  const errors = new ErrorHistoryPageObject(screen);
  await failRequestOffline({ app, browser, screen });
  await errors.open();
  const release = await holdFailedErrorDismissal(browser);
  await errors.dismissFirst();
  await expect(errors.empty).toBeFocused();
  await errors.focusLevelFilter();
  await expect(errors.levelFilter).toBeFocused();
  release();
  await expect(errors.rows).toHaveCount(1);
  await expect(errors.dismissalStatus).toHaveText("");
  await expect(errors.levelFilter).toBeFocused();
});

describe("on a phone", () => {
  beforeEach(async ({ browser }) => {
    await browser.setViewport({ width: 390, height: 844 });
  });

  test("opens the error history from the sidebar in a sheet", async ({
    app,
    browser,
    screen,
  }) => {
    const errors = new ErrorHistoryPageObject(screen);
    const shell = new AppShellPageObject(app, screen);
    await failRequestOffline({ app, browser, screen });
    await shell.openNavigation();
    await expect(errors.openCount).toHaveText("1");
    await errors.open();
    await expect(errors.dialog).toBeVisible();
    await expect(errors.rows).toHaveCount(1);
    await errors.dismissFirst();
    await expect(errors.empty).toBeVisible();
    await errors.close();
    await shell.openNavigation();
    await expect(errors.openCount).toHaveCount(0);
  });
});
