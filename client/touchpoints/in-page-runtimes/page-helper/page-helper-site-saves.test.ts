import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptServicesWithLazySiteLogic } from "@/features/core/live/services/content-script/lazy-site-services";
import {
  FEED_SITES,
  holdReadBeforeSave,
} from "@/features/core/tests/test-site-pages";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { openPageHelper } from "./test-fixtures/page-helper-app";

runOnTestServer();

/** The site scripts in the phone's page, which reach the app by its relay. */
async function openSite({ url, script, render }: (typeof FEED_SITES)[number]) {
  const page = await openPageHelper({ pageUrl: url });
  const server = watchCloudCalls(page.app);
  const { websiteView } = page.relay;
  vi.stubGlobal("window", websiteView);
  vi.stubGlobal("document", websiteView.document);
  for (const name of [
    "Element",
    "HTMLElement",
    "HTMLButtonElement",
    "MutationObserver",
  ] as const)
    vi.stubGlobal(name, (websiteView as unknown as TestWindow)[name]);
  render();
  const start = async () => {
    const services = setupContentScriptServicesWithLazySiteLogic({
      webExtAPIs: page.app.webExtAPIs,
      window,
      document,
      runtimeConfig: createAppRuntimeConfig(),
      bgModules: page.background,
      readSaveAccount: createPageStateAccountReader(
        () => page.helper.state.user,
      ),
    });
    await services.siteLogics.initialize();
    onTestFinished(() => services.siteLogics.cleanup());
    // The page helper loads the TikTok script after its start.
    await vi.waitFor(() => expect(services[script]).toBeDefined(), {
      timeout: 10_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { ...page, server, start };
}

it.each(FEED_SITES)(
  "does not save a $site post for an account that signs in on the phone after the click",
  async (site) => {
    const page = await openSite(site);
    const read = holdReadBeforeSave(site.site, page.app.holdNext);
    await page.start();
    document.querySelector<HTMLElement>(site.button)!.click();
    await read.reached;
    await page.signInSecondAccount();
    await vi.waitFor(() =>
      expect(page.helper.state.user?.id).toBe(page.app.secondUser.id),
    );
    // The app hears that the page has the next account.
    await new Promise((resolve) => setTimeout(resolve, 20));

    read.release();

    const isSaved = async () =>
      (await page.server.saved(page.app.second.user.id)).length > 0;
    await vi.waitFor(
      async () =>
        expect(page.failures.length > 0 || (await isSaved())).toBe(true),
      { timeout: 15_000 },
    );
    expect(await isSaved()).toBe(false);
    expect(await page.server.saved(page.app.first.user.id)).toEqual([]);
    expect(page.failures).toEqual([site.context]);
  },
  40_000,
);

it.each(FEED_SITES)(
  "saves a $site post for the account of the phone's page",
  async (site) => {
    const page = await openSite(site);
    const read = holdReadBeforeSave(site.site, page.app.holdNext);
    await page.start();
    document.querySelector<HTMLElement>(site.button)!.click();
    await read.reached;

    read.release();

    await vi.waitFor(
      async () =>
        expect(await page.server.saved(page.app.first.user.id)).toHaveLength(1),
      { timeout: 15_000 },
    );
    expect(page.failures).toEqual([]);
  },
  40_000,
);
