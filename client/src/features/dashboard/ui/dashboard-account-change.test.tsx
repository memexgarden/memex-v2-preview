import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { setupChatAccounts } from "@/features/ai-chat/ui/test-fixtures/ai-chat-accounts-app";
import { PROVIDER_MODEL } from "@/features/ai-chat/ui/test-fixtures/ai-chat-stream-lifecycle-fixtures";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  ExtUIContextProvider,
  type ExtUIContextProviderProps,
} from "@/features/core/live/ui/context-provider";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay/context";
import {
  buildSavedPage,
  seedOwnNote,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { WebChromeLocalStorage } from "@/features/local-storage/storage/web-chrome-local-storage";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import type { Props } from "../types";
import { DASHBOARD_STATE_CACHE_STORAGE_KEY } from "../utils/state-cache";
import { Dashboard } from "./index";

/** The browser objects that the dashboard uses without the window name. */
const BROWSER_NAMES = [
  "CustomEvent",
  "DOMParser",
  "Element",
  "Event",
  "HTMLElement",
  "HTMLInputElement",
  "IntersectionObserver",
  "KeyboardEvent",
  "MutationObserver",
  "Node",
  "Range",
  "ResizeObserver",
  "ShadowRoot",
  "getComputedStyle",
  "getSelection",
  "history",
  "matchMedia",
  "navigator",
] as const;

const PAGE_TITLE = "Private page of the first account";
const NOTE_TEXT = "Private note of the first account";
const REPLY_TEXT = "Private reply to the first account";
const SPACE_NAME = "Private space of the first account";
const DRAFT_TEXT = "Private draft of the first account";
const NEXT_TITLE = "Page of the next account";

/**
 * The real dashboard of the first account on the in-process database. Only
 * the search server answers with prepared results.
 */
async function setupDashboard(options?: { isExtension?: boolean }) {
  const app = await setupChatAccounts();
  for (const name of BROWSER_NAMES) {
    const value = window[name] as unknown;
    vi.stubGlobal(
      name,
      typeof value === "function" && /^[a-z]/.test(name)
        ? value.bind(window)
        : value,
    );
  }
  // The app pages have a doctype, and the formula renderer needs one.
  Object.defineProperty(document, "compatMode", { value: "CSS1Compat" });
  const { globalLogic, cloud, sql } = app;
  const answerSearch = (page: string, title: string) => {
    const meta = { returnedCount: 1, hasMore: false };
    cloud.setMockResponse("stream-search", [
      {
        type: "results",
        results: [{ ...buildSavedPage(page), title }],
        meta,
      },
      { type: "complete", meta },
    ]);
  };
  const own = await seedOwnNote(app);
  await sql.query(
    "update public.content_entities set metadata = $2 where id = $1",
    [
      own.note,
      JSON.stringify({
        content: {
          type: "doc",
          content: [
            { type: "paragraph", content: [{ type: "text", text: NOTE_TEXT }] },
          ],
        },
      }),
    ],
  );
  await app.storage.views.createView(app.firstUser.id, {
    title: SPACE_NAME,
    scope: { version: 1, expression: { type: "library" } },
  });
  const threadId = await app.saveThread(app.first, REPLY_TEXT);
  await app.modules.auth.initialize();
  await globalLogic.refreshGlobalState();
  answerSearch(own.page, PAGE_TITLE);
  const uiCapabilities = createAppUICapabilities();
  // An extension page has no saved values in its own localStorage.
  if (options?.isExtension)
    uiCapabilities.dashboard = {
      ...uiCapabilities.dashboard,
      getPageLocalStorage: () => null,
    };
  const context = {
    services: app.uiServices,
    bgModules: app.bgModules,
    globalLogic,
    events: globalLogic.events,
    uiCapabilities,
    lifecycle: "external",
  } as unknown as Omit<ExtUIContextProviderProps, "children"> & Props;
  // Without act, React updates the page in its own time, as in a browser.
  const show = () => {
    const root = createRoot(
      document.body.appendChild(document.createElement("div")),
    );
    const close = () => flushSync(() => root.unmount());
    onTestFinished(async () => {
      close();
      // The search ends in a task of its own and then sends its telemetry.
      for (let task = 0; task < 3; task++)
        await new Promise((resolve) => setTimeout(resolve));
    });
    root.render(
      <OverlayEnvironmentProvider anchor={document.body}>
        <ExtUIContextProvider {...context}>
          <ThemeProvider theme="dark">
            <Dashboard {...context} />
          </ThemeProvider>
        </ExtUIContextProvider>
      </OverlayEnvironmentProvider>,
    );
    return close;
  };
  /** What the page shows, with the text of its fields. */
  const shown = () =>
    [
      document.body.textContent,
      ...Array.from(
        document.querySelectorAll<HTMLInputElement>("input, textarea"),
        (field) => field.value,
      ),
    ].join("\n");
  const waitUntilShown = (text: string) =>
    vi.waitFor(() => expect(shown()).toContain(text), 4_000);
  /**
   * The second account signs in outside this dashboard, for example in another
   * tab. The dashboard gets only the event of the auth module.
   */
  const signInElsewhere = async () => {
    const next = await seedOwnNote({ sql, firstUser: app.secondUser });
    answerSearch(next.page, NEXT_TITLE);
    await app.signIn(app.second);
  };
  const cachedIds = () => Object.keys(globalLogic.state.contentEntities);
  return {
    ...app,
    ...own,
    threadId,
    show,
    shown,
    cachedIds,
    waitUntilShown,
    signInElsewhere,
  };
}

it("shows the next account its own search results and spaces", async () => {
  const app = await setupDashboard();
  const spaces = () =>
    app.globalLogic.plugins.views.state.views.map(({ title }) => title);
  app.show();
  await app.waitUntilShown(PAGE_TITLE);
  await expect.poll(spaces).toContain(SPACE_NAME);

  await app.signInElsewhere();

  await app.waitUntilShown(NEXT_TITLE);
  expect(app.shown()).not.toContain(PAGE_TITLE);
  expect(app.cachedIds()).not.toContain(app.page);
  expect(spaces()).not.toContain(SPACE_NAME);
}, 30_000);

it("closes the chat of the earlier account and its draft", async () => {
  const app = await setupDashboard();
  const { globalLogic } = app;
  app.show();
  await app.waitUntilShown(PAGE_TITLE);
  globalLogic.events.emitDetached({
    type: "dashboardRouteRequested",
    route: "agent-chat",
    threadId: app.threadId,
  });
  // The message list measures its rows, and this page has no layout. So the
  // composer and the loaded thread show that the chat is open.
  await expect.poll(app.cachedIds).toContain(app.threadId);
  await app.waitUntilShown(PROVIDER_MODEL.name);
  const composer = document.querySelector<
    HTMLElement & {
      editor: { commands: { insertContent(text: string): void } };
    }
  >(".ProseMirror");
  composer!.editor.commands.insertContent(DRAFT_TEXT);
  await app.waitUntilShown(DRAFT_TEXT);

  await app.signInElsewhere();

  await app.waitUntilShown(NEXT_TITLE);
  expect(app.shown()).not.toContain(DRAFT_TEXT);
  expect(app.cachedIds()).not.toContain(app.threadId);
}, 30_000);

it("closes the notes of the earlier account", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitUntilShown(PAGE_TITLE);
  app.globalLogic.events.emitDetached({
    type: "showNotes",
    contentEntityId: app.page,
  });
  await app.waitUntilShown(NOTE_TEXT);

  await app.signInElsewhere();

  await app.waitUntilShown(NEXT_TITLE);
  expect(app.shown()).not.toContain(NOTE_TEXT);
  expect(app.cachedIds()).not.toContain(app.note);
  expect(app.globalLogic.state.referencesByContentEntityId).not.toHaveProperty(
    app.page,
  );
}, 30_000);

it("drops the content when the session ends", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitUntilShown(PAGE_TITLE);

  await app.signOut();

  expect(app.cachedIds()).not.toContain(app.page);
}, 30_000);

it.each([{ host: "web app" }, { host: "extension" }])(
  "opens the stored search in the $host only for its account",
  async ({ host }) => {
    const app = await setupDashboard({ isExtension: host === "extension" });
    const { dashboard } = app.bgModules;
    if (host === "web app") {
      const storage = new WebChromeLocalStorage({ storage: localStorage });
      vi.spyOn(app.webExtAPIs.storage.local, "get").mockImplementation(((
        keys: string,
      ) => storage.get(keys)) as never);
      vi.spyOn(app.webExtAPIs.storage.local, "set").mockImplementation(((
        values: Record<string, unknown>,
      ) => storage.set(values)) as never);
    }
    await dashboard.persistStateCachePatch({
      search: { query: DRAFT_TEXT, viewMode: "list" },
    });
    const close = app.show();
    await app.waitUntilShown(DRAFT_TEXT);
    close();

    await app.signInElsewhere();
    app.show();

    await app.waitUntilShown(NEXT_TITLE);
    expect(app.shown()).not.toContain(DRAFT_TEXT);
    // The layout belongs to the device, so it stays.
    await dashboard.persistStateCachePatch({
      search: { searchMode: "hybrid" },
    });
    expect(
      await dashboard.getPersistedValue(DASHBOARD_STATE_CACHE_STORAGE_KEY),
    ).toMatchObject({
      userId: app.secondUser.id,
      search: { query: "", viewMode: "list", searchMode: "hybrid" },
    });
  },
  30_000,
);
