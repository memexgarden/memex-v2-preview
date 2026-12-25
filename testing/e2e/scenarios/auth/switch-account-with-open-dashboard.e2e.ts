import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  addNote,
  createCompletedChatThread,
  signIn,
  test,
} from "../../fixtures.ts";
import {
  saveCapturedPage,
  waitUntilSearchable,
} from "../../fixtures-captured-pages.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";
import { SecondTabPageObject } from "../../page-objects/second-tab-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";

// Pages of testing/e2e/captures/web-pages-two-domains.json. "puggles" is only
// in the text of the Wikipedia page.
const FIRST_PAGE_URL = "https://en.wikipedia.org/wiki/Echidna";
const FIRST_PAGE_WORD = "puggles";
const SECOND_PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meter";
const NOTE = "Ask the zoo about the puggles";
const DRAFT = "Compare this with my other notes";

/**
 * The first account has a page with a note, and a chat. The second account has
 * another page. The first account is signed in.
 */
async function setUp({
  app,
  browser,
  screen,
  accounts,
}: {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
}) {
  const first = await accounts.create();
  const second = await accounts.create();
  const firstPage = await saveCapturedPage(first, FIRST_PAGE_URL);
  const secondPage = await saveCapturedPage(second, SECOND_PAGE_URL);
  await addNote(first, firstPage.id, NOTE);
  const chat = await createCompletedChatThread(first);
  await waitUntilSearchable([firstPage, secondPage]);
  await signIn(app, browser, first);
  /** Changes the account in a second tab while the dashboard stays open. */
  const inSecondTab = async (change: () => Promise<void>) => {
    const [dashboardTab] = browser.tabs();
    await change();
    await dashboardTab!.activate();
  };
  return {
    second,
    firstPage,
    secondPage,
    chat,
    library: new LibraryPageObject(app, screen),
    ask: new AskChatPageObject(app, screen, browser),
    notes: new NotesSidebarPageObject(screen),
    secondTab: new SecondTabPageObject(app, browser, screen),
    inSecondTab,
  };
}

describe("another account signs in while the dashboard is open", () => {
  test("replaces the search of the first account with the library of the second", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { library, secondTab, firstPage, secondPage, ...t } = await setUp({
      app,
      browser,
      screen,
      accounts,
    });
    const signInPage = new SignInPageObject(app, screen);
    await library.goto();
    await library.search(FIRST_PAGE_WORD);
    await expect(library.card(firstPage.title)).toBeVisible();
    await evidence.capture("search-of-first-account", undefined, {
      layout: true,
    });

    await t.inSecondTab(() => secondTab.switchAccount(t.second));

    await evidence.capture("search-after-account-change", undefined, {
      layout: true,
    });
    await expect(library.card(secondPage.title)).toBeVisible();
    await expect(library.card(firstPage.title)).toBeHidden();
    await expect(library.searchField).toHaveValue("");
    // The search that this device stored is not the one of the first account.
    await browser.reload();
    await expect(library.card(secondPage.title)).toBeVisible();
    await expect(library.searchField).toHaveValue("");

    await t.inSecondTab(() => secondTab.signOut());

    await expect(signInPage.heading).toBeVisible();
    await expect(library.card(secondPage.title)).toBeHidden();
    await evidence.capture("search-after-sign-out", undefined, {
      layout: true,
    });
  });

  test("closes the open chat of the first account with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { ask, library, secondTab, chat, secondPage, ...t } = await setUp({
      app,
      browser,
      screen,
      accounts,
    });
    await ask.gotoThread(chat.id);
    await expect(ask.sentMessage(chat.question)).toBeVisible();
    await ask.typeMessage(DRAFT);
    await expect(ask.messageField).toHaveText(DRAFT);
    await evidence.capture("chat-of-first-account", undefined, {
      layout: true,
    });

    await t.inSecondTab(() => secondTab.switchAccount(t.second));

    await evidence.capture("chat-after-account-change", undefined, {
      layout: true,
    });
    await expect(ask.sentMessage(chat.question)).toBeHidden();
    await expect(library.card(secondPage.title)).toBeVisible();
    // The address does not name the chat of the first account either.
    expect(await ask.openChatSessionId()).toBeNull();
    await ask.goto();
    await expect(ask.messageField).toHaveText("");
    await expect(ask.sentMessage(chat.question)).toBeHidden();
    await evidence.capture("chat-of-next-account", undefined, {
      layout: true,
    });
  });

  test("closes the open notes of the first account", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { library, notes, secondTab, firstPage, secondPage, ...t } =
      await setUp({ app, browser, screen, accounts });
    await library.goto();
    await library.openCardNotes(firstPage.title);
    await expect(notes.note(NOTE)).toBeVisible();
    await evidence.capture("notes-of-first-account", undefined, {
      layout: true,
    });

    await t.inSecondTab(() => secondTab.switchAccount(t.second));

    await evidence.capture("notes-after-account-change", undefined, {
      layout: true,
    });
    await expect(library.card(secondPage.title)).toBeVisible();
    await expect(notes.note(NOTE)).toBeHidden();
    await expect(library.card(firstPage.title)).toBeHidden();
  });
});

describe("the account signs out in another tab", () => {
  test("closes the open chat with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { ask, secondTab, chat, ...t } = await setUp({
      app,
      browser,
      screen,
      accounts,
    });
    await ask.gotoThread(chat.id);
    await expect(ask.sentMessage(chat.question)).toBeVisible();
    await ask.typeMessage(DRAFT);
    await expect(ask.messageField).toHaveText(DRAFT);

    await t.inSecondTab(() => secondTab.signOut());

    await evidence.capture("chat-after-sign-out", undefined, { layout: true });
    await expect(new SignInPageObject(app, screen).heading).toBeVisible();
    await expect(ask.sentMessage(chat.question)).toBeHidden();
    await expect(ask.messageField).toBeHidden();
  });

  test("closes the open notes", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const { library, notes, secondTab, firstPage, ...t } = await setUp({
      app,
      browser,
      screen,
      accounts,
    });
    await library.goto();
    await library.openCardNotes(firstPage.title);
    await expect(notes.note(NOTE)).toBeVisible();

    await t.inSecondTab(() => secondTab.signOut());

    await evidence.capture("notes-after-sign-out", undefined, { layout: true });
    await expect(new SignInPageObject(app, screen).heading).toBeVisible();
    await expect(notes.note(NOTE)).toBeHidden();
    await expect(library.card(firstPage.title)).toBeHidden();
  });
});
