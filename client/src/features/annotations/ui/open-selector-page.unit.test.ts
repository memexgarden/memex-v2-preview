import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID } from "@app/common/features/web-extension-api/utils/command-bridge-protocol";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { WebExtensionService } from "@/features/web-extension-api/services/web-extension-service";
import { openSelectorPage } from "./open-selector-page";
import { createTestSelector } from "./test-highlight-anchoring";

const MESSAGE = "Could not open the page of the highlight.";
const CONTEXT = "annotations:open-page-and-scroll-to-selector";

/** Opens a highlight whose page is not cached, with the real app and database. */
async function setup(options: {
  isWebApp: boolean;
  selector?: Parameters<typeof createTestSelector>[1];
}) {
  const app = await setupSharedReadApp();
  const { globalLogic, bgModules, uiServices } = app;
  const shown: string[] = [];
  globalLogic.events.listen((event) => {
    if (event.type === "showError") shown.push(event.message);
  });
  const openedUrls: string[] = [];
  const pageId = crypto.randomUUID();
  app.capturedErrors.length = 0;
  const open = () =>
    Effect.runPromise(
      openSelectorPage({
        deps: {
          browser: { openInNewTab: (url) => void openedUrls.push(url) },
          buildFlags: { isWebApp: options.isWebApp },
          errorHandling: bgModules.errorHandling,
          events: globalLogic.events,
          pageInteractions: bgModules.pageInteractions,
          runtimeConfig: createAppRuntimeConfig(),
          services: { logger: uiServices.logger },
          webExtension: new WebExtensionService({
            runtime: app.webExtAPIs.runtime,
            windowObject: window,
          }),
        },
        getContentEntities: () => globalLogic.state.contentEntities,
        selector: createTestSelector(crypto.randomUUID(), {
          target_id: pageId,
          ...options.selector,
        }),
        signal: new AbortController().signal,
      }),
    );
  return {
    ...app,
    open,
    pageId,
    shown,
    openedUrls,
    captured: () =>
      app.capturedErrors.flatMap((event) =>
        event.type === "captureError"
          ? [
              {
                context: event.options?.context,
                message: (event.error as Error).message,
              },
            ]
          : [],
      ),
  };
}

describe("the page of a highlight that does not open", () => {
  it("shows and captures the error in the extension", async () => {
    const app = await setup({ isWebApp: false });

    await app.open();

    expect(app.shown).toEqual([MESSAGE]);
    expect(app.captured()).toEqual([
      {
        context: CONTEXT,
        message: `Content entity not found for contentId: ${app.pageId}`,
      },
    ]);
    expect(app.openedUrls).toEqual([]);
  }, 30_000);

  it("shows and captures the error in the web app without the extension", async () => {
    const app = await setup({ isWebApp: true });
    const read = app.holdNext("get_content_entities");

    const opening = app.open();
    await read.reached;
    read.fail(new Error("The page request failed"));
    await opening;

    expect(app.shown).toEqual([MESSAGE]);
    expect(app.captured()).toEqual([
      {
        context: CONTEXT,
        message: expect.stringContaining("The page request failed"),
      },
    ]);
    expect(app.openedUrls).toEqual([]);
  }, 30_000);

  it.each([
    { reason: "The page was not found.", selector: {} },
    {
      reason: "The page has no web address.",
      selector: { target_entity: { type: "web" } },
    },
    {
      reason: "Only the Memex extension can open this highlight.",
      selector: { selector_type: "image" },
    },
  ])(
    "shows in the web app: $reason",
    async ({ reason, selector }) => {
      const app = await setup({ isWebApp: true, selector });

      await app.open();

      expect(app.shown).toEqual([`${MESSAGE} ${reason}`]);
      expect(app.captured()).toEqual([{ context: CONTEXT, message: reason }]);
      expect(app.openedUrls).toEqual([]);
    },
    30_000,
  );

  it("shows and captures the error of the link that replaces the extension", async () => {
    const app = await setup({ isWebApp: true });
    // The page says that the extension is ready, but nothing answers there.
    const ready = document.createElement("meta");
    ready.id = MEMEX_EXTENSION_COMMAND_READY_ELEMENT_ID;
    document.head.append(ready);
    const read = app.holdNext("get_content_entities");

    await app.open();
    await read.reached;
    read.fail(new Error("The page request failed"));

    await vi.waitFor(() => expect(app.shown).toEqual([MESSAGE]));
    expect(app.captured().map(({ context }) => context)).toEqual([
      CONTEXT,
      CONTEXT,
    ]);
    expect(app.captured()[1].message).toContain("The page request failed");
  }, 30_000);
});
