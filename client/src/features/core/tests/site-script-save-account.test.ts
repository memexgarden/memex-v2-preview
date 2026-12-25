import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptServices } from "@/features/core/live/services/content-script";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import {
  runOnTestServer,
  setupSharedReadApp,
} from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { FEED_SITES, holdReadBeforeSave } from "./test-site-pages";

runOnTestServer();

/** The site scripts of the extension, with the real background and server. */
async function openSite({ url, script, render }: (typeof FEED_SITES)[number]) {
  const app = await setupSharedReadApp();
  const server = watchCloudCalls(app);
  const page = window as unknown as TestWindow;
  page.happyDOM.setURL(url);
  for (const name of [
    "Element",
    "HTMLElement",
    "HTMLButtonElement",
    "MutationObserver",
  ] as const)
    vi.stubGlobal(name, page[name]);
  render();
  const shown: ExtUIEvent[] = [];
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    shown.push(event);
  });
  const start = async () => {
    const services = setupContentScriptServices({
      webExtAPIs: app.webExtAPIs,
      window,
      document,
      runtimeConfig: createAppRuntimeConfig(),
      bgModules: app.bgModules,
    });
    const logic = services[script]!;
    if ("attachEvents" in logic) logic.attachEvents(events);
    await logic.initialize();
    onTestFinished(() => logic.cleanup());
  };
  return { ...app, server, shown, start };
}

it.each(FEED_SITES)(
  "does not save a $site post for an account that signs in after the click",
  async (site) => {
    const app = await openSite(site);
    const read = holdReadBeforeSave(site.site, app.holdNext);
    await app.start();
    document.querySelector<HTMLElement>(site.button)!.click();
    await read.reached;
    await app.switchTo(app.second);

    read.release();

    const isSaved = async () =>
      (await app.server.saved(app.second.user.id)).length > 0;
    await vi.waitFor(
      async () =>
        expect(app.capturedErrors.length > 0 || (await isSaved())).toBe(true),
      { timeout: 15_000 },
    );
    expect(await isSaved()).toBe(false);
    expect(await app.server.saved(app.first.user.id)).toEqual([]);
    expect(app.server.calls).not.toContain("save-content-entity");
    expect(app.capturedErrors).toMatchObject([
      {
        error: {
          message:
            "Your account changed. Check which account is signed in, then try again.",
        },
        options: { context: site.context },
      },
    ]);
    // The next account does not see a failure of this one.
    expect(app.shown).toEqual([]);
  },
  40_000,
);

it.each(FEED_SITES)(
  "saves a $site post for the account that clicked",
  async (site) => {
    const app = await openSite(site);
    const read = holdReadBeforeSave(site.site, app.holdNext);
    await app.start();
    document.querySelector<HTMLElement>(site.button)!.click();
    await read.reached;

    read.release();

    await vi.waitFor(
      async () =>
        expect(await app.server.saved(app.first.user.id)).toHaveLength(1),
      { timeout: 15_000 },
    );
    expect(app.capturedErrors).toEqual([]);
  },
  40_000,
);
