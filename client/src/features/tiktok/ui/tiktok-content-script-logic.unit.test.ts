// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.tiktok.com/foryou"}
import { EventEmitter } from "@app/common/features/core/events/event-emitter";
import type { ExtUIEvent } from "@/features/core/live/ui/types";
import { afterEach, expect, it, vi } from "vitest";
import { TikTokContentScriptLogic } from "./tiktok-content-script-logic";

const CARD = `
  <article data-e2e="recommend-list-item-container">
    <div data-more-menu-item-id="123"></div>
    <a data-e2e="video-author-avatar" href="/@memex">memex</a>
    <button data-e2e="like-icon">Like</button>
  </article>`;

afterEach(() => {
  document.body.innerHTML = "";
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(page: Document = document) {
  const getSettingsForSettingsRoute = vi
    .fn()
    .mockRejectedValue(new Error("offline"));
  const logic = new TikTokContentScriptLogic({
    document: page,
    webExtAPIs: { runtime: { getURL: (path: string) => path } },
    bgModules: {
      settings: { getSettingsForSettingsRoute },
      errorHandling: { events: { emitDetached: vi.fn() } },
    },
  } as unknown as ConstructorParameters<typeof TikTokContentScriptLogic>[0]);
  return { logic, getSettingsForSettingsRoute };
}

/** Opens the context menu of a video and returns the Memex items in it. */
async function openMenu(): Promise<number> {
  const menu = document.createElement("div");
  menu.className = "TUXPopover-content context-menu TUXMenu";
  document.body.append(menu);
  await settle();
  return menu.querySelectorAll(".memex-tiktok-save-menu-item").length;
}

it("adds its menu item only while it runs", async () => {
  const { logic } = setup();
  expect(await openMenu()).toBe(0);

  await logic.initialize();
  // The start also adds the item to the menu that was already open.
  expect(document.querySelectorAll(".memex-tiktok-save-menu-item").length).toBe(
    1,
  );
  expect(await openMenu()).toBe(1);

  const stopped = logic.cleanup();
  expect(await openMenu()).toBe(0);
  await stopped;

  await logic.initialize();
  expect(await openMenu()).toBe(1);
  await logic.cleanup();
});

it("handles a click on Like one time while it runs", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const { logic, getSettingsForSettingsRoute } = setup();
  document.body.innerHTML = CARD;
  // TikTok can stop the click before it reaches the document.
  document
    .querySelector("article")!
    .addEventListener("click", (event) => event.stopPropagation());
  const clickLike = async () => {
    document.querySelector("button")!.click();
    await settle();
  };

  await clickLike();
  expect(getSettingsForSettingsRoute).not.toHaveBeenCalled();
  await logic.initialize();
  await clickLike();
  expect(getSettingsForSettingsRoute).toHaveBeenCalledTimes(1);
  await logic.cleanup();
  await clickLike();
  expect(getSettingsForSettingsRoute).toHaveBeenCalledTimes(1);
  await logic.initialize();
  await clickLike();
  expect(getSettingsForSettingsRoute).toHaveBeenCalledTimes(2);
  await logic.cleanup();
});

it("waits for the body of a page that still loads, until the stop", async () => {
  const pageWithoutBody = () => {
    const page = document.implementation.createHTMLDocument();
    page.body.remove();
    return page;
  };
  const itemsWhenReady = (page: Document) => {
    const body = page.createElement("body");
    body.innerHTML =
      '<div class="TUXPopover-content context-menu TUXMenu"></div>';
    page.documentElement.append(body);
    page.dispatchEvent(new Event("DOMContentLoaded"));
    return page.querySelectorAll(".memex-tiktok-save-menu-item").length;
  };

  const page = pageWithoutBody();
  const { logic } = setup(page);
  await logic.initialize();
  expect(itemsWhenReady(page)).toBe(1);
  await logic.cleanup();

  const stoppedPage = pageWithoutBody();
  const stopped = setup(stoppedPage).logic;
  await stopped.initialize();
  await stopped.cleanup();
  expect(itemsWhenReady(stoppedPage)).toBe(0);
});

async function setupSaves({
  save,
  trackAction = async () => {},
}: {
  save: () => Promise<unknown>;
  trackAction?: () => Promise<void>;
}) {
  const reported: { error: unknown; options: { context: string } }[] = [];
  const statuses: unknown[] = [];
  const saveFeed = vi.fn(save);
  const logic = new TikTokContentScriptLogic({
    document,
    webExtAPIs: { runtime: { getURL: (path: string) => path } },
    getServices: () => ({
      upgradeFlow: {
        requestUpgradeFlow: async () => {
          throw new Error("the browser blocked the page");
        },
      },
    }),
    bgModules: {
      settings: { getSettingsForSettingsRoute: async () => null },
      pageInteractions: {
        saveTikTokFromFeed: saveFeed,
        saveContentEntity: save,
      },
      onboarding: { trackAction },
      errorHandling: {
        events: { emitDetached: (event: never) => reported.push(event) },
      },
    },
  } as unknown as ConstructorParameters<typeof TikTokContentScriptLogic>[0]);
  const events = new EventEmitter<ExtUIEvent>();
  events.listen((event) => {
    if (event.type === "showSaveNotification") statuses.push(event.status);
  });
  logic.attachEvents(events);
  await logic.initialize();
  const reports = () =>
    reported.map(({ error, options }) => [
      (error as Error).message,
      options.context,
    ]);
  return { logic, saveFeed, statuses, reports };
}

const noCredits = Object.assign(new Error("no credits"), {
  errorCode: "SAVE_CONTENT_INSUFFICIENT_CREDITS",
});

it("reports a pricing page that does not open, for each way to save", async () => {
  document.body.innerHTML = CARD;
  const { logic, statuses, reports } = await setupSaves({
    save: async () => {
      throw noCredits;
    },
  });

  document.querySelector("button")!.click();
  await vi.waitFor(() => expect(reports()).toHaveLength(1));

  document.body.innerHTML = `
    <div class="TUXPopover-content context-menu TUXMenu">
      <a class="link-a11y-focus" href="/@memex/video/123">Video</a>
    </div>`;
  await settle();
  const item = document.querySelector<HTMLElement>(
    ".memex-tiktok-save-menu-item",
  )!;
  item.click();
  await vi.waitFor(() => expect(reports()).toHaveLength(2));

  expect(reports()).toEqual([
    ["the browser blocked the page", "cs-tiktok-feed-save"],
    ["the browser blocked the page", "cs-tiktok-context-menu-save"],
  ]);
  expect(statuses).toEqual(["saving", "error", "saving", "error"]);
  expect(item.dataset.loadState).toBe("error");
  await logic.cleanup();
});

it("shows and reports a save once that fails after the stop", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  document.body.innerHTML = CARD;
  const save = Promise.withResolvers<unknown>();
  const { logic, statuses, reports } = await setupSaves({
    save: () => save.promise,
  });
  document.querySelector("button")!.click();
  await vi.waitFor(() => expect(statuses).toEqual(["saving"]));
  await logic.cleanup();

  save.reject(new Error("offline"));

  await vi.waitFor(() => expect(statuses).toEqual(["saving", "error"]));
  expect(reports()).toEqual([["offline", "cs-tiktok-feed-save"]]);
});

it("accepts the next save while the onboarding update still runs", async () => {
  document.body.innerHTML = CARD;
  const { logic, saveFeed, statuses } = await setupSaves({
    save: async () => ({ processingRequestId: "request-1" }),
    trackAction: () => new Promise(() => {}),
  });
  const like = document.querySelector("button")!;

  like.click();
  await vi.waitFor(() => expect(statuses).toEqual(["saving", "success"]));
  await settle();
  like.click();

  await vi.waitFor(() => expect(saveFeed).toHaveBeenCalledTimes(2));
  await logic.cleanup();
});
