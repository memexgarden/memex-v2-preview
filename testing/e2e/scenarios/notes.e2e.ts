import { beforeEach, describe, test } from "@e2e-dev/web";
import { expect } from "e2e";
import { goOffline, resetApp, signInAsOwner, testOwner } from "../fixtures.ts";
import { AppShellPageObject } from "../page-objects/app-shell-page-object.ts";
import { NotesPageObject } from "../page-objects/notes-page-object.ts";
import { SignInPageObject } from "../page-objects/sign-in-page-object.ts";

beforeEach(async ({ app, browser }) => {
  await resetApp(app, browser);
  await signInAsOwner(app, browser);
});

describe("notes", () => {
  test("adds a note, and keeps it after a reload", async ({
    app,
    browser,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await expect(notes.emptyList).toBeVisible();

    await notes.addNote("Shopping list", "Milk and bread.");

    await expect(notes.noteListItem("Shopping list")).toContainText(
      "Milk and bread.",
    );
    await expect(notes.titleField).toHaveValue("");
    await browser.reload();
    await expect(notes.noteListItem("Shopping list")).toContainText(
      "Milk and bread.",
    );
  });

  test("saves a changed note, and keeps the change after a reload", async ({
    app,
    browser,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await notes.addNote("Trip plan", "Book the train.");
    await notes.editNote("Trip plan");
    await expect(notes.editHeading).toBeVisible();
    await expect(notes.titleField).toHaveValue("Trip plan");
    await expect(notes.bodyField).toHaveValue("Book the train.");

    await notes.saveNote("Trip plan for May", "Book the train and a room.");

    await expect(notes.heading).toBeVisible();
    await expect(notes.noteListItem("Trip plan for May")).toContainText(
      "Book the train and a room.",
    );
    await browser.reload();
    await expect(notes.noteListItem("Trip plan for May")).toContainText(
      "Book the train and a room.",
    );
  });

  test("keeps the note as it was when the user cancels an edit", async ({
    app,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await notes.addNote("Reading list");
    await notes.editNote("Reading list");
    await notes.titleField.fill("A title that is not saved");

    await notes.cancelEdit();

    await expect(notes.noteListItem("Reading list")).toBeVisible();
    await expect(notes.noteListItem("A title that is not saved")).toHaveCount(
      0,
    );
  });

  test("deletes a note, and keeps it deleted after a reload", async ({
    app,
    browser,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await notes.addNote("Old note");
    await notes.addNote("New note");

    await notes.deleteNote("Old note");

    await expect(notes.noteListItem("Old note")).toHaveCount(0);
    await expect(notes.noteListItem("New note")).toBeVisible();
    await browser.reload();
    await expect(notes.noteListItem("New note")).toBeVisible();
    await expect(notes.noteListItem("Old note")).toHaveCount(0);
  });
});

describe("navigation", () => {
  test("puts the add form below the page heading", async ({ app, screen }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();

    await expect(notes.heading).toBeVisible();
    await expect(notes.formHeading).toBeVisible();
  });

  for (const address of ["/notes", "/notes/missing", "/NOTES"]) {
    test(`marks Notes as current at ${address}`, async ({ app, screen }) => {
      const notes = new NotesPageObject(app, screen);
      await notes.goto(address);

      await expect(notes.notesLink).toHaveAttribute("aria-current", "page");
    });
  }

  test("does not mark Notes as current for a similar path prefix", async ({
    app,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto("/notes-archive");

    await expect(notes.notesLink).toBeVisible();
    await expect(notes.notesLink).not.toHaveAttribute("aria-current");
  });

  test("shows the list at once when the user comes back to it", async ({
    app,
    browser,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await notes.addNote("Shopping list");
    await notes.editNote("Shopping list");
    await expect(notes.editHeading).toBeVisible();

    // Offline, the list cannot load again. Only the list that the first visit
    // loaded can be on the page.
    await goOffline(browser);
    await notes.openNotesList();

    await expect(notes.noteListItem("Shopping list")).toBeVisible();
    await expect(notes.loadingNotes).toBeHidden();
  });

  test("goes back to the list with no new load", async ({
    app,
    browser,
    screen,
  }) => {
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    await notes.addNote("Trip plan");
    await notes.editNote("Trip plan");
    await expect(notes.editHeading).toBeVisible();
    await goOffline(browser);

    await browser.back();

    await expect(notes.noteListItem("Trip plan")).toBeVisible();
    await expect(notes.loadingNotes).toBeHidden();
  });

  test("keeps the scroll position of the list when the user comes back to it", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ width: 900, height: 400 });
    const notes = new NotesPageObject(app, screen);
    await notes.goto();
    for (const title of ["First", "Second", "Third", "Fourth"]) {
      await notes.addNote(title, "A body that takes room on the page.");
    }
    await notes.noteListItem("First").scrollIntoView();
    await expect.poll(() => notes.topOf(notes.heading)).toBeLessThan(0);

    await notes.editNote("First");
    await expect(notes.editHeading).toBeVisible();
    await browser.back();

    await expect(notes.noteListItem("First")).toBeVisible();
    await expect.poll(() => notes.topOf(notes.heading)).toBeLessThan(0);
    await expect
      .poll(() => notes.topOf(notes.noteListItem("First")))
      .toBeGreaterThanOrEqual(0);
  });
});

describe("phone navigation", () => {
  beforeEach(async ({ browser }) => {
    await browser.setViewport({ width: 390, height: 844 });
  });

  test("keeps the title and the navigation button visible at 780px", async ({
    app,
    browser,
    screen,
  }) => {
    await browser.setViewport({ width: 780, height: 900 });
    const shell = new AppShellPageObject(app, screen);
    const notes = new NotesPageObject(app, screen);
    await shell.goto();

    await expect(notes.heading).toBeVisible();
    await expect(shell.sidebarTrigger).toBeVisible();
    await expect(shell.navigation).toBeHidden();
    await shell.openNavigation();
    await expect(shell.sidebarDialog).toBeVisible();
    await expect(notes.notesLink).toBeVisible();
  });

  test("opens with the keyboard and gives the focus back on Escape", async ({
    app,
    screen,
  }) => {
    const shell = new AppShellPageObject(app, screen);
    const notes = new NotesPageObject(app, screen);
    await shell.goto();

    await expect(notes.heading).toBeVisible();
    await expect(shell.navigation).toBeHidden();
    await shell.sidebarTrigger.press("Enter");
    await expect(shell.sidebarDialog).toBeVisible();
    await expect(shell.userName(testOwner.name)).toBeVisible();
    await expect(notes.notesLink).toHaveAttribute("aria-current", "page");

    await shell.closeNavigation();
    await expect(shell.sidebarTrigger).toBeFocused();
    await expect(shell.sidebarDialog).toBeHidden();
  });

  test("closes after the user follows Notes", async ({ app, screen }) => {
    const shell = new AppShellPageObject(app, screen);
    const notes = new NotesPageObject(app, screen);
    await shell.openAddress("/no-such-page");
    await shell.openNavigation();
    await expect(shell.sidebarDialog).toBeVisible();

    await notes.notesLink.click();

    await expect(notes.heading).toBeVisible();
    await expect(shell.sidebarDialog).toBeHidden();
  });

  test("signs the user out", async ({ app, screen }) => {
    const shell = new AppShellPageObject(app, screen);
    const signIn = new SignInPageObject(app, screen);
    await shell.goto();
    await shell.openNavigation();
    await expect(shell.sidebarDialog).toBeVisible();

    await shell.signOut();

    await expect(signIn.heading).toBeVisible();
    await expect(shell.sidebarDialog).toBeHidden();
  });
});
