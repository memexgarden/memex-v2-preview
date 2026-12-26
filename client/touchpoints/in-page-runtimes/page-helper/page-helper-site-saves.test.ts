import type { Window as TestWindow } from "happy-dom";
import { expect, it, onTestFinished, vi } from "vitest";
import { createAppRuntimeConfig } from "@/features/core/live/create-app-runtime-config";
import { setupContentScriptServicesWithLazySiteLogic } from "@/features/core/live/services/content-script/lazy-site-services";
import {
  FEED_SITES,
  holdReadBeforeSave,
  TIKTOK_MENU,
} from "@/features/core/tests/test-site-pages";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
import { watchCloudCalls } from "@/features/global-ui-state/ui/test-fixtures/cloud-call-watch";
import { runOnTestServer } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { CallbackErrorHandlingService } from "@/features/error-handling/services/callback-error-handling-service";
import { mountPageHelperTools } from "./mount-page-tools";
import { openPageHelper } from "./test-fixtures/page-helper-app";

runOnTestServer();

/** The site scripts in the phone's page, which reach the app by its relay. */
async function openSite({
  url,
  script,
  render,
}: Pick<(typeof FEED_SITES)[number], "url" | "script" | "render">) {
  const page = await openPageHelper({ pageUrl: url });
  const server = watchCloudCalls(page.app);
  const { websiteView } = page.relay;
  vi.stubGlobal("window", websiteView);
  vi.stubGlobal("document", websiteView.document);
  for (const name of [
    "Element",
    "HTMLElement",
    "HTMLAnchorElement",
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

/** Mounts the page tools as the phone does, for the first account. */
async function mountTools(page: Awaited<ReturnType<typeof openSite>>) {
  await page.closePageTools();
  for (const name of [
    "getComputedStyle",
    "requestAnimationFrame",
    "cancelAnimationFrame",
  ] as const)
    vi.stubGlobal(name, window[name].bind(window));
  const { document } = window;
  let tools: Parameters<
    Parameters<typeof mountPageHelperTools>[0]["onMount"]
  >[0];
  await mountPageHelperTools({
    transport: page.pageTransport,
    errorHandling: new CallbackErrorHandlingService({
      report: ({ context }) => page.failures.push(context),
    }),
    pageHelperHost: page.host,
    baseUrl: "https://memex.garden",
    tabId: 1,
    renderMode: "viewer-frame",
    createMount: () => {
      const host = document.createElement("div");
      const shadow = host.attachShadow({ mode: "open" });
      const container = document.createElement("div");
      shadow.append(container);
      document.body.append(host);
      return { host, shadow, container };
    },
    removeMount: ({ host }) => host.remove(),
    isCurrent: () => true,
    onMount: (mounted) => {
      tools = mounted;
    },
    unmountContentScript: () => {},
  });
  onTestFinished(() => tools.cleanup());
  await page.bridge.pushInitialState();
  await vi.waitFor(() =>
    expect(tools.globalLogic.state.user?.id).toBe(page.app.firstUser.id),
  );
  return tools!;
}

it.each(["like", "bookmark"])(
  "shows the pressed Shorts %s button before the page contacts the phone and after the save",
  async (action) => {
    const site = FEED_SITES.find(({ script }) => script === "youtubeShorts")!;
    const page = await openSite(site);
    await page.start();
    const button = document.querySelector<HTMLButtonElement>(
      `#shorts-${action}-btn`,
    )!;
    const pressed = () => button.getAttribute("aria-pressed");
    expect(pressed()).toBe("false");
    button.addEventListener("click", (event) => {
      if (!event.defaultPrevented) {
        button.setAttribute("aria-pressed", String(pressed() !== "true"));
      }
      event.stopPropagation();
    });
    const pressedAtHandoff = page.relay.atNextMessageToApp(pressed);

    button.click();

    expect(await pressedAtHandoff).toBe("true");
    await vi.waitFor(
      async () =>
        expect(await page.server.saved(page.app.first.user.id)).toHaveLength(1),
      { timeout: 15_000 },
    );
    expect(pressed()).toBe("true");
    expect(page.failures).toEqual([]);
  },
  40_000,
);

it("gives the site scripts the account that the mounted page tools show", async () => {
  const site = FEED_SITES.find(({ script }) => script === "youtubeShorts")!;
  const page = await openSite(site);
  const tools = await mountTools(page);
  const read = holdReadBeforeSave(site.site, page.app.holdNext);
  document.querySelector<HTMLElement>(site.button)!.click();
  await read.reached;
  await page.signInSecondAccount();
  await vi.waitFor(() =>
    expect(tools.globalLogic.state.user?.id).toBe(page.app.secondUser.id),
  );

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
}, 40_000);

it("saves a TikTok video from its menu and shows the save", async () => {
  const page = await openSite({
    ...FEED_SITES.find(({ script }) => script === "tiktok")!,
    render: () => {
      document.body.innerHTML = TIKTOK_MENU;
    },
  });
  const tools = await mountTools(page);
  const statuses: string[] = [];
  tools.globalLogic.events.listen((event) => {
    if (event.type === "showSaveNotification") statuses.push(event.status);
  });
  const findItem = () =>
    document.querySelector<HTMLElement>(".memex-tiktok-save-menu-item");
  await vi.waitFor(() => expect(findItem()).not.toBeNull(), {
    timeout: 10_000,
  });

  findItem()!.click();

  await vi.waitFor(
    async () =>
      expect(await page.server.savedTypes(page.app.first.user.id)).toEqual([
        "tiktok",
      ]),
    { timeout: 15_000 },
  );
  await vi.waitFor(() => expect(statuses).toEqual(["saving", "success"]));
  expect(page.failures).toEqual([]);
}, 40_000);

it("saves a liked Facebook reel and asks the page for its notice", async () => {
  const site = FEED_SITES.find(({ script }) => script === "facebook")!;
  const page = await openSite({
    ...site,
    render: () => {
      site.render();
      // Its overlay needs the styles of the build.
      document.querySelector("video")!.remove();
    },
  });
  const tools = await mountTools(page);
  const statuses: string[] = [];
  tools.globalLogic.events.listen((event) => {
    if (event.type === "showSaveNotification") statuses.push(event.status);
  });

  document.querySelector<HTMLElement>(site.button)!.click();

  await vi.waitFor(() => expect(statuses).toEqual(["saving", "success"]), {
    timeout: 15_000,
  });
  expect(page.failures).toEqual([]);
}, 40_000);
