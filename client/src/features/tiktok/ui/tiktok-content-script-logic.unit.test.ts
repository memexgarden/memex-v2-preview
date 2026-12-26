// @vitest-environment jsdom
// @vitest-environment-options {"url": "https://www.tiktok.com/foryou"}
import { afterEach, expect, it, vi } from "vitest";
import { createPageStateAccountReader } from "@/features/core/utils/save-account";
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
    readSaveAccount: createPageStateAccountReader(() => ({ id: "user-1" })),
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

it("reports a failed onboarding save write once even after cleanup", async () => {
  let rejectTrack: (error: unknown) => void = () => {};
  const error = new Error("onboarding failed");
  const captureError = vi.fn();
  const trackAction = vi.fn(
    () =>
      new Promise<void>((_, reject) => {
        rejectTrack = reject;
      }),
  );
  const logic = new TikTokContentScriptLogic({
    document,
    readSaveAccount: createPageStateAccountReader(() => ({ id: "user-1" })),
    webExtAPIs: { runtime: { getURL: (path: string) => path } },
    bgModules: {
      settings: {
        getSettingsForSettingsRoute: async () => ({
          tiktokIntegration: { config: { enabledSaveTypes: ["like"] } },
        }),
      },
      pageInteractions: {
        saveTikTokFromFeed: async () => ({ processingRequestId: "req-1" }),
      },
      onboarding: { trackAction },
      errorHandling: { events: { emitDetached: captureError } },
    },
  } as unknown as ConstructorParameters<typeof TikTokContentScriptLogic>[0]);

  document.body.innerHTML = CARD;
  await logic.initialize();
  document.querySelector("button")!.click();
  await vi.waitFor(() => {
    expect(trackAction).toHaveBeenCalledTimes(1);
  });

  await logic.cleanup();
  rejectTrack(error);
  await settle();

  expect(captureError).toHaveBeenCalledTimes(1);
  expect(captureError).toHaveBeenCalledWith({
    type: "captureError",
    error,
    options: { context: "tiktok-onboarding-save", errorClass: "yellow" },
  });
});
