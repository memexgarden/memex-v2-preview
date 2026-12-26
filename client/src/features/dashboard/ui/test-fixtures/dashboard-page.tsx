import type { ReactNode } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { expect, onTestFinished, vi } from "vitest";
import { setupChatAccounts } from "@/features/ai-chat/ui/test-fixtures/ai-chat-accounts-app";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import {
  ExtUIContextProvider,
  type ExtUIContextProviderProps,
} from "@/features/core/live/ui/context-provider";
import { OverlayEnvironmentProvider } from "@/features/core/ui/components/overlay/context";
import { seedOwnNote } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ThemeProvider } from "@/features/ui-theme/ui/provider";
import type { Props } from "../../types";
import { Dashboard } from "../index";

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

export const NOTE_TEXT = "Private note of the first account";
const REPLY_TEXT = "Private reply to the first account";
export const SPACE_NAME = "Private space of the first account";
export const NEXT_SPACE = "Space of the next account";
// What the search shows without a search server. The dashboard is then open.
const SEARCH_ENDED = "Search stream closed before completion";

type ShownDashboard = Partial<
  Pick<
    Props,
    | "context"
    | "initialRoute"
    | "previewViewportHeight"
    | "previewViewportWidth"
  >
>;

/**
 * The real dashboard of the first account on the in-process database. It has
 * no search server, so the search finds nothing. The browser scenario
 * auth/switch-account-with-open-dashboard.e2e.ts covers the search results.
 */
export async function setupDashboard(options?: {
  isExtension?: boolean;
  /** The page shows before its account and settings load, as on a new visit. */
  isNotLoaded?: boolean;
}) {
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
  if (!options?.isNotLoaded) await globalLogic.refreshGlobalState();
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
  const render = (page: ReactNode) => {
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
          <ThemeProvider theme="dark">{page}</ThemeProvider>
        </ExtUIContextProvider>
      </OverlayEnvironmentProvider>,
    );
    return close;
  };
  const show = (props?: ShownDashboard) =>
    render(<Dashboard {...context} {...props} />);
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
    vi.waitFor(() => expect(shown()).toContain(text), 40_000);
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
    context,
    render,
    show,
    shown,
    cachedIds,
    waitUntilShown,
    waitForSpace,
    signInElsewhere,
    openNotes,
  };
}
