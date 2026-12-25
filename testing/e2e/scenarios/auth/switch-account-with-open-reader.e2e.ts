import { type Browser, describe, type WebApp } from "@e2e-dev/web";
import { expect, type Screen } from "e2e";
import {
  type Accounts,
  addNote,
  createCitedPdfChatThread,
  signIn,
  test,
} from "../../fixtures.ts";
import { saveCapturedPage } from "../../fixtures-captured-pages.ts";
import { AskChatPageObject } from "../../page-objects/ask-chat-page-object.ts";
import { LibraryPageObject } from "../../page-objects/library-page-object.ts";
import { NotesSidebarPageObject } from "../../page-objects/notes-sidebar-page-object.ts";
import { SecondTabPageObject } from "../../page-objects/second-tab-page-object.ts";
import { SignInPageObject } from "../../page-objects/sign-in-page-object.ts";
import { ViewerPageObject } from "../../page-objects/viewer-page-object.ts";

// Pages of testing/e2e/captures/web-pages-two-domains.json.
const FIRST_PAGE_URL = "https://en.wikipedia.org/wiki/Echidna";
const SECOND_PAGE_URL =
  "https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meter";
// The question of testing/e2e/captures/agent-chat-cited-pdf-turn.json.
const QUESTION =
  "Summarize the key ideas of this page in a clear and concise bullet list.";
const NOTE = "Ask the zoo about the puggles";
const DRAFT = "Compare this with my other notes";

interface Fixtures {
  app: WebApp;
  browser: Browser;
  screen: Screen;
  accounts: Accounts;
}

async function setUp({ app, browser, screen, accounts }: Fixtures) {
  const first = await accounts.create();
  const second = await accounts.create({ name: "Second Tester" });
  const secondPage = await saveCapturedPage(second, SECOND_PAGE_URL);
  const secondTab = new SecondTabPageObject(app, browser, screen);
  /** Changes the account in a second tab while the reader stays open. */
  const inSecondTab = async (change: () => Promise<void>) => {
    const [readerTab] = browser.tabs();
    await change();
    await readerTab!.activate();
  };
  return {
    first,
    viewer: new ViewerPageObject(app, screen, browser),
    signInPage: new SignInPageObject(app, screen),
    nextLibraryCard: new LibraryPageObject(app, screen).card(secondPage.title),
    signOut: () => inSecondTab(() => secondTab.signOut()),
    switchToSecond: () => inSecondTab(() => secondTab.switchAccount(second)),
  };
}

/** The first account has a chat and an unsent message beside a PDF. */
async function openChat(fixtures: Fixtures) {
  const { app, browser, screen } = fixtures;
  const { first, viewer, ...t } = await setUp(fixtures);
  const chat = await createCitedPdfChatThread(first);
  await signIn(app, browser, first);
  const ask = new AskChatPageObject(app, screen, browser);
  await viewer.open(chat.pdfId);
  await viewer.sidebarActionButton("Ask AI").click({ modifiers: ["Shift"] });
  await ask.openHistory();
  await ask.sourceHistoryThread(chat.pdfTitle, QUESTION).click();
  await expect(ask.sentMessage(QUESTION)).toBeVisible();
  await ask.typeMessage(DRAFT);
  await expect(ask.messageField).toHaveText(DRAFT);
  return { ...t, question: ask.sentMessage(QUESTION), draft: ask.messageField };
}

/** The first account has a note and an unsaved one in the sheet of a phone. */
async function openPhoneNotes(fixtures: Fixtures) {
  const { app, browser, screen } = fixtures;
  const { first, viewer, ...t } = await setUp(fixtures);
  const page = await saveCapturedPage(first, FIRST_PAGE_URL);
  await addNote(first, page.id, NOTE);
  await signIn(app, browser, first);
  const note = new NotesSidebarPageObject(screen).note(NOTE);
  await viewer.openOnPhone(page.id);
  await viewer.phoneFooterButton("Notes").click();
  await expect(note).toBeVisible();
  const draft = viewer.phonePanelField("Note editor");
  await draft.click();
  await draft.pressSequentially(DRAFT);
  await expect(draft).toHaveText(DRAFT);
  return { ...t, note, draft };
}

describe("another account signs in while the reader is open", () => {
  test("closes the chat beside a PDF with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const t = await openChat({ app, browser, screen, accounts });
    await evidence.capture("chat-of-first-account", undefined, {
      layout: true,
    });

    await t.switchToSecond();

    await evidence.capture("chat-after-account-change", undefined, {
      layout: true,
    });
    await expect(t.question).toBeHidden();
    await expect(t.draft).toBeHidden();
    await expect(t.nextLibraryCard).toBeVisible();
  });

  test("closes the notes sheet of a phone with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const t = await openPhoneNotes({ app, browser, screen, accounts });
    await evidence.capture("phone-notes-of-first-account", undefined, {
      layout: true,
    });

    await t.switchToSecond();

    await evidence.capture("phone-notes-after-account-change", undefined, {
      layout: true,
    });
    await expect(t.note).toBeHidden();
    await expect(t.draft).toBeHidden();
    await expect(t.nextLibraryCard).toBeVisible();
  });
});

describe("the account signs out in another tab while the reader is open", () => {
  test("closes the chat beside a PDF with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const t = await openChat({ app, browser, screen, accounts });

    await t.signOut();

    await evidence.capture("chat-after-sign-out", undefined, { layout: true });
    await expect(t.question).toBeHidden();
    await expect(t.draft).toBeHidden();
    await expect(t.signInPage.heading).toBeVisible();
  });

  test("closes the notes sheet of a phone with its draft", async ({
    app,
    browser,
    screen,
    accounts,
    evidence,
  }) => {
    const t = await openPhoneNotes({ app, browser, screen, accounts });

    await t.signOut();

    await evidence.capture("phone-notes-after-sign-out", undefined, {
      layout: true,
    });
    await expect(t.note).toBeHidden();
    await expect(t.draft).toBeHidden();
    await expect(t.signInPage.heading).toBeVisible();
  });
});
