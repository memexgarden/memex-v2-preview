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
import { seedOwnNote } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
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

const NOTE_TEXT = "Private note of the first account";
const REPLY_TEXT = "Private reply to the first account";
const SPACE_NAME = "Private space of the first account";
const DRAFT_TEXT = "Private draft of the first account";
const NEXT_SPACE = "Space of the next account";
// What the search shows without a search server. The dashboard is then open.
const SEARCH_ENDED = "Search stream closed before completion";

/**
 * The real dashboard of the first account on the in-process database. It has
 * no search server, so the search finds nothing. The browser scenario
 * auth/switch-account-with-open-dashboard.e2e.ts covers the search results.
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
  const { globalLogic, sql } = app;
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
  const createSpace = (userId: string, title: string) =>
    app.storage.views.createView(userId, {
      title,
      scope: { version: 1, expression: { type: "library" } },
    });
  await app.switchTo(app.second);
  await createSpace(app.secondUser.id, NEXT_SPACE);
  await app.switchTo(app.first);
  await createSpace(app.firstUser.id, SPACE_NAME);
  const threadId = await app.saveThread(app.first, REPLY_TEXT);
  await app.modules.auth.initialize();
  await globalLogic.refreshGlobalState();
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
  const show = (props?: Pick<Props, "context" | "initialRoute">) => {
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
            <Dashboard {...context} {...props} />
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
    vi.waitFor(() => expect(shown()).toContain(text), 15_000);
  const waitForSpace = async (title: string) => {
    await waitUntilShown(SEARCH_ENDED);
    await expect
      .poll(() => globalLogic.plugins.views.state.views.map((v) => v.title), {
        timeout: 4_000,
      })
      .toEqual([title]);
  };
  /**
   * The second account signs in outside this dashboard, for example in another
   * tab. The dashboard gets only the event of the auth module.
   */
  const signInElsewhere = async () => {
    await app.signIn(app.second);
  };
  const openNotes = async () => {
    globalLogic.events.emitDetached({
      type: "showNotes",
      contentEntityId: own.page,
    });
    await waitUntilShown(NOTE_TEXT);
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
    waitForSpace,
    signInElsewhere,
    openNotes,
  };
}

it("shows the next account only its own spaces", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitForSpace(SPACE_NAME);

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
}, 30_000);

it("closes the chat of the earlier account and its draft", async () => {
  const app = await setupDashboard();
  const { globalLogic } = app;
  app.show();
  await app.waitForSpace(SPACE_NAME);
  globalLogic.events.emitDetached({
    type: "dashboardRouteRequested",
    route: "agent-chat",
    threadId: app.threadId,
  });
  // The message list measures its rows, and this page has no layout. So the
  // composer and the loaded thread show that the chat is open.
  // The first chat of a page loads its code, which takes seconds on a busy CI.
  await expect.poll(app.cachedIds, { timeout: 15_000 }).toContain(app.threadId);
  await app.waitUntilShown(PROVIDER_MODEL.name);
  const composer = document.querySelector<
    HTMLElement & {
      editor: { commands: { insertContent(text: string): void } };
    }
  >(".ProseMirror");
  composer!.editor.commands.insertContent(DRAFT_TEXT);
  await app.waitUntilShown(DRAFT_TEXT);

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
  expect(app.shown()).not.toContain(DRAFT_TEXT);
  expect(app.cachedIds()).not.toContain(app.threadId);
}, 30_000);

it("closes the notes of the earlier account", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitForSpace(SPACE_NAME);
  await app.openNotes();

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
  expect(app.shown()).not.toContain(NOTE_TEXT);
  expect(app.cachedIds()).not.toContain(app.note);
  expect(app.globalLogic.state.referencesByContentEntityId).not.toHaveProperty(
    app.page,
  );
}, 30_000);

it("closes the search in a sidebar", async () => {
  const app = await setupDashboard();
  app.show({ context: "sidebar", initialRoute: "search" });
  await app.waitForSpace(SPACE_NAME);
  // From now on the search server answers, without results.
  app.cloud.setMockResponse("stream-search", {
    stream: [{ type: "complete" }],
  });
  const field = document.querySelector<HTMLInputElement>(
    "[aria-label='Search']:is(input, textarea)",
  )!;
  // React sees only a value that the setter of the element itself gives.
  const { set } = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field),
    "value",
  )!;
  set!.call(field, DRAFT_TEXT);
  field.dispatchEvent(new window.Event("input", { bubbles: true }) as never);
  field.dispatchEvent(
    new window.KeyboardEvent("keydown", {
      key: "Enter",
      bubbles: true,
    }) as never,
  );
  await app.waitUntilShown(DRAFT_TEXT);

  await app.signInElsewhere();

  await expect.poll(app.shown).not.toContain(DRAFT_TEXT);
}, 30_000);

it("closes the notes in a sidebar", async () => {
  const app = await setupDashboard();
  app.show({ context: "sidebar", initialRoute: "search" });
  await app.waitForSpace(SPACE_NAME);
  await app.openNotes();

  await app.signInElsewhere();

  await app.waitForSpace(NEXT_SPACE);
  expect(app.shown()).not.toContain(NOTE_TEXT);
}, 30_000);

it("drops the content when the session ends", async () => {
  const app = await setupDashboard();
  app.show();
  await app.waitForSpace(SPACE_NAME);
  await app.openNotes();

  await app.signOut();

  expect(app.cachedIds()).toEqual([]);
  await expect.poll(app.shown).not.toContain(NOTE_TEXT);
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
    await dashboard.persistStateCachePatch(
      { search: { query: DRAFT_TEXT, viewMode: "list" } },
      app.firstUser.id,
    );
    const close = app.show();
    await app.waitUntilShown(DRAFT_TEXT);
    close();

    await app.signInElsewhere();
    app.show();

    await app.waitForSpace(NEXT_SPACE);
    expect(app.shown()).not.toContain(DRAFT_TEXT);
    // The layout belongs to the device, so it stays.
    await dashboard.persistStateCachePatch(
      { search: { searchMode: "hybrid" } },
      app.secondUser.id,
    );
    expect(
      await dashboard.getPersistedValue(DASHBOARD_STATE_CACHE_STORAGE_KEY),
    ).toMatchObject({
      userId: app.secondUser.id,
      search: { query: "", viewMode: "list", searchMode: "hybrid" },
    });
  },
  30_000,
);

it("does not store a waiting search for the next account", async () => {
  const app = await setupDashboard();
  const { dashboard } = app.bgModules;
  const { local } = app.webExtAPIs.storage;
  const set = local.set.bind(local);
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  onTestFinished(() => release.resolve());
  vi.spyOn(local, "set").mockImplementationOnce((async (
    values: Record<string, unknown>,
  ) => {
    reached.resolve();
    await release.promise;
    await set(values);
  }) as never);
  const save = (query: string) =>
    dashboard.persistStateCachePatch(
      { search: { query } },
      app.globalLogic.state.user?.id,
    );
  const waiting = [save("earlier"), save(DRAFT_TEXT)];
  await reached.promise;

  await app.signInElsewhere();
  release.resolve();
  await Promise.all(waiting);
  // A page that has not heard of the change still names the first account.
  await dashboard.persistStateCachePatch(
    { search: { query: DRAFT_TEXT } },
    app.firstUser.id,
  );
  await dashboard.persistStateCachePatch(
    { search: { searchMode: "hybrid" } },
    app.secondUser.id,
  );

  expect(
    await dashboard.getPersistedValue(DASHBOARD_STATE_CACHE_STORAGE_KEY),
  ).toMatchObject({
    userId: app.secondUser.id,
    search: { query: "", searchMode: "hybrid" },
  });
}, 30_000);
