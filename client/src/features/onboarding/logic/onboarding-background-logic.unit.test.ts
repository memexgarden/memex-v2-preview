import { describe, expect, it } from "vitest";
import {
  ONBOARDING_MEMEX_WIKIPEDIA_URL,
  ONBOARDING_TWITTER_URL,
  ONBOARDING_YOUTUBE_VIDEO_URLS,
} from "@app/common/features/core/utils/onboarding/onboarding-tutorial-urls";
import { getOnboardingContentTypesForSelection } from "@app/common/features/core/utils/onboarding/onboarding-content-types";
import { getMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  setupOnboardingBackgroundLogic,
  settled,
  startedPath,
  STARTED_AT,
  USER_ID,
} from "./test-onboarding-background-logic";

const WEB_ENTITY = {
  id: "content-web",
  libraryId: "library-web",
  url: ONBOARDING_MEMEX_WIKIPEDIA_URL,
};
const PAGE_URL = "https://example.com/article";

function selector(
  selectorType: string,
  overrides: { targetContentId?: string; metadata?: object } = {},
) {
  return {
    id: "selector-1",
    targetContentId: overrides.targetContentId ?? WEB_ENTITY.id,
    metadata: { selector_type: selectorType, ...overrides.metadata },
  };
}

describe("OnboardingBackgroundLogic progress", () => {
  it.each([WEB_ENTITY.id, WEB_ENTITY.libraryId])(
    "completes the highlight step for a text highlight on %s",
    async (targetContentId) => {
      const context = setupOnboardingBackgroundLogic({
        path: startedPath(["web"]),
        contentEntities: [WEB_ENTITY],
      });

      const path = await context.logic.trackAnnotationSave({
        newSelectors: [selector("text_selector", { targetContentId })],
      });

      expect(path?.progress["annotation-web-highlight"]).toEqual(
        expect.any(String),
      );
      expect(context.user.onboardingPath).toEqual(path);
      expect(context.updateCachedPath).toHaveBeenCalledWith(path, USER_ID);
      expect(context.emitted).toEqual([
        {
          type: "onboardingPathChanged",
          onboardingPath: path,
          userId: USER_ID,
        },
      ]);
    },
  );

  it("ignores a highlight on a page outside the tutorial", async () => {
    const path = startedPath(["web"]);
    const context = setupOnboardingBackgroundLogic({
      path,
      contentEntities: [{ ...WEB_ENTITY, url: PAGE_URL }],
    });

    expect(
      await context.logic.trackAnnotationSave({
        newSelectors: [selector("text_selector")],
      }),
    ).toEqual(path);
  });

  it("applies each selector of one save to the result of the one before it", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"]),
      contentEntities: [WEB_ENTITY],
    });

    const path = await context.logic.trackAnnotationSave({
      newSelectors: [
        selector("text_selector"),
        selector("media_range", {
          metadata: { start_time: 12, end_time: 20 },
        }),
        selector("video_screenshot"),
        selector("area_selector"),
      ],
    });

    expect(path?.progress["annotation-web-highlight"]).toEqual(
      expect.any(String),
    );
  });

  it("completes a page save and an X bookmark on their tutorial pages", async () => {
    const web = setupOnboardingBackgroundLogic({ path: startedPath(["web"]) });
    const twitter = setupOnboardingBackgroundLogic({
      path: startedPath(["twitter"]),
    });
    const youtube = setupOnboardingBackgroundLogic({
      path: startedPath(["youtube"]),
    });

    await web.logic.trackAction({
      action: "save-page",
      url: ONBOARDING_MEMEX_WIKIPEDIA_URL,
    });
    await twitter.logic.trackTwitterInteraction({
      url: ONBOARDING_TWITTER_URL,
      interaction: "bookmark",
    });
    await youtube.logic.trackSummarizeStart({
      url: ONBOARDING_YOUTUBE_VIDEO_URLS[0],
    });

    expect(web.user.onboardingPath?.progress["save-page-web"]).toBeDefined();
    expect(
      twitter.user.onboardingPath?.progress["bookmark-tweet"],
    ).toBeDefined();
    expect(
      youtube.user.onboardingPath?.progress["summarize-youtube"],
    ).toBeDefined();
  });

  it("does not write when the saved content changes nothing", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"]),
    });

    expect(
      await context.logic.trackContentSaved({ contentType: "linkedin" }),
    ).toBeNull();
    expect(context.updateUser).not.toHaveBeenCalled();
  });

  it("runs simultaneous updates one after the other", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"]),
    });

    await Promise.all([
      context.logic.completeSubsteps({ substepIds: ["save-page-web"] }),
      context.logic.completeSubsteps({
        substepIds: ["annotation-web-highlight"],
      }),
    ]);

    expect(context.user.onboardingPath?.progress["content-web"]).toBeDefined();
  });

  it("starts the extension tutorial and keeps the first start time", async () => {
    const path = startedPath(["web"]);
    delete path.progress["extension-tutorial-started"];
    delete path.progress.questionnaire;
    const context = setupOnboardingBackgroundLogic({ path });

    const first = await context.logic.startExtensionTutorial();
    expect(first?.progress["extension-tutorial-started"]).toEqual(
      expect.any(String),
    );
    expect(first?.progress.questionnaire).toEqual(expect.any(String));

    const restarted = setupOnboardingBackgroundLogic({
      path: startedPath(["web"]),
    });
    expect(
      (await restarted.logic.startExtensionTutorial())?.progress[
        "extension-tutorial-started"
      ],
    ).toBe(STARTED_AT);
  });

  it("does not complete an invalid questionnaire at the tutorial start", async () => {
    const path = startedPath([]);
    delete path.progress.questionnaire;
    const context = setupOnboardingBackgroundLogic({ path });

    const next = await context.logic.startExtensionTutorial();

    expect(next?.progress.questionnaire).toBeUndefined();
    expect(next?.progress["extension-tutorial-started"]).toBe(STARTED_AT);
  });

  it("does not start the tutorial after onboarding ends", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"], { onboarding_complete: STARTED_AT }),
    });

    expect(await context.logic.startExtensionTutorial()).toBeNull();
    expect(context.updateUser).not.toHaveBeenCalled();
  });

  it("keeps recorded progress that a stale path does not have, but not the pause", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"], {
        "save-page-web": STARTED_AT,
        "overlay-paused": STARTED_AT,
      }),
    });

    const saved = await context.logic.saveCurrentOnboardingPath(
      startedPath(["web"], { "annotation-web-highlight": STARTED_AT }),
    );

    expect(saved.progress).toEqual({
      questionnaire: STARTED_AT,
      "extension-tutorial-started": STARTED_AT,
      "save-page-web": STARTED_AT,
      "annotation-web-highlight": STARTED_AT,
    });
    expect(context.updateUser).toHaveBeenCalledWith(USER_ID, {
      onboardingPath: saved,
    });
    expect(context.updateCachedPath).toHaveBeenCalledWith(saved, USER_ID);
    expect(context.emitted).toEqual([
      {
        type: "onboardingPathChanged",
        onboardingPath: saved,
        userId: USER_ID,
      },
    ]);
  });

  it("does not save the path of another account", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"]),
    });

    await expect(
      context.logic.saveCurrentOnboardingPath(startedPath(["web"]), {
        expectedUserId: "user-2",
      }),
    ).rejects.toThrow("The account changed before saving onboarding.");
    expect(context.updateUser).not.toHaveBeenCalled();
  });

  it("completes a save step for content that was saved since the start", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["linkedin"]),
      savedContent: [{ id: "content-1" }],
    });

    const path = await context.logic.getCurrentOnboardingPath();

    expect(path?.progress["save-content-linkedin"]).toEqual(expect.any(String));
    expect(context.getLatestContentEntities).toHaveBeenCalledWith(
      {
        limit: 1,
        filters: {
          tag_ids: [],
          contentTypes: getOnboardingContentTypesForSelection("linkedin"),
          timeRange: { start: Date.parse(STARTED_AT) },
        },
      },
      USER_ID,
    );
  });

  it("returns no path to a signed-out user", async () => {
    const context = setupOnboardingBackgroundLogic({
      path: startedPath(["web"]),
      signedIn: false,
    });

    expect(await context.logic.getCurrentOnboardingPath()).toBeNull();
  });
});

describe("OnboardingBackgroundLogic content scripts", () => {
  const restrictedTabs = [
    { id: 2, url: "chrome://extensions" },
    { id: 3, url: "about:blank" },
    { id: 4, url: "edge://settings" },
    { id: 5, url: "https://chrome.google.com/webstore/detail/memex" },
    { id: 6, url: getMemexUrl("/dashboard") },
    { id: 7 },
    { url: PAGE_URL },
  ];

  it("replaces the content script of each normal tab after an update", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [
        { id: 1, url: PAGE_URL },
        ...restrictedTabs,
        { id: 8, pendingUrl: PAGE_URL },
      ],
      loadedTabIds: [1],
    });

    await context.logic.simulateUpdate({ reason: "update" });

    expect([...context.calls].sort()).toEqual([
      "inject 1 content-script.js",
      "inject 8 content-script.js",
      "unload 1 1.2.3 true",
      "unload 8 1.2.3 true",
    ]);
  });

  it("only unloads content scripts without the scripting permission", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [{ id: 1, url: PAGE_URL }],
      canScript: false,
    });

    await context.logic.simulateUpdate({ newVersion: "2.0.0" });

    expect(context.calls).toEqual(["unload 1 2.0.0 false"]);
  });

  it("logs a failed replacement and continues with the other tabs", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [
        { id: 1, url: PAGE_URL },
        { id: 2, url: PAGE_URL },
      ],
    });
    const error = new Error("Cannot access contents of the page");
    context.executeScript.mockRejectedValueOnce(error);

    await context.logic.onAutoUpdatePermissionGranted();

    expect(context.loggedErrors).toEqual([
      {
        message: "Failed to reinject content script into tab",
        details: { tabId: 1, error },
      },
    ]);
    expect(context.calls).toContain("inject 2 content-script.js");
    expect(context.calls).not.toContain("reload extension");
  });

  it("reloads the extension after it announces an available update", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [{ id: 1, url: PAGE_URL }],
    });
    await context.logic.initialize();

    await context.events.onUpdateAvailable.emit({ version: "2.0.0" });
    await settled();

    expect(context.calls).toEqual([
      "unload 1 2.0.0 true",
      "inject 1 content-script.js",
      "reload extension",
    ]);
  });

  it("injects a missing content script into an activated or loaded tab", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [{ id: 1, url: PAGE_URL }, ...restrictedTabs],
    });
    await context.logic.initialize();

    await context.events.onActivated.emit({ tabId: 1 });
    await context.events.onUpdated.emit(1, { status: "loading" });
    await context.events.onUpdated.emit(1, { status: "complete" });
    for (const tabId of [2, 3, 4, 5, 6, 7, 99]) {
      await context.events.onActivated.emit({ tabId });
    }

    expect(context.calls).toEqual([
      "inject 1 content-script.js",
      "inject 1 content-script.js",
    ]);
    expect(context.loggedErrors).toEqual([]);
  });

  it("checks the active tabs at the start", async () => {
    const tab = { id: 1, url: PAGE_URL };
    const context = setupOnboardingBackgroundLogic({
      tabs: [tab],
      activeTabs: [tab],
    });

    await context.logic.initialize();
    await settled();

    expect(context.calls).toEqual(["inject 1 content-script.js"]);
  });

  it("does not inject over a loaded script or without permission", async () => {
    const tabs = [{ id: 1, url: PAGE_URL }];
    const loaded = setupOnboardingBackgroundLogic({ tabs, loadedTabIds: [1] });
    const denied = setupOnboardingBackgroundLogic({ tabs, canScript: false });

    for (const context of [loaded, denied]) {
      await context.logic.initialize();
      await context.events.onActivated.emit({ tabId: 1 });
      expect(context.calls).toEqual([]);
    }
  });

  it("runs one check at a time for a tab", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [{ id: 1, url: PAGE_URL }],
    });
    await context.logic.initialize();

    await Promise.all([
      context.events.onActivated.emit({ tabId: 1 }),
      context.events.onUpdated.emit(1, { status: "complete" }),
    ]);

    expect(context.checkLoaded).toHaveBeenCalledTimes(1);
    expect(context.calls).toEqual(["inject 1 content-script.js"]);
  });

  it("logs a failed injection", async () => {
    const context = setupOnboardingBackgroundLogic({
      tabs: [{ id: 1, url: PAGE_URL }],
    });
    const error = new Error("Cannot access contents of the page");
    context.executeScript.mockRejectedValueOnce(error);
    await context.logic.initialize();

    await context.events.onActivated.emit({ tabId: 1 });

    expect(context.loggedErrors).toEqual([
      {
        message: "Failed to inject content script into tab",
        details: { tabId: 1, error },
      },
    ]);
  });
});

describe("OnboardingBackgroundLogic browser actions", () => {
  it("creates the context menu and sends each click to the tab", async () => {
    const context = setupOnboardingBackgroundLogic();
    await context.logic.initialize();

    expect(
      context.createdMenus.map(({ id, contexts }) => [id, contexts]),
    ).toEqual([
      ["memex-add-highlight", ["selection"]],
      ["memex-add-note", ["selection"]],
      ["memex-ask-ai", ["selection"]],
      ["memex-save-image", ["image", "selection"]],
    ]);

    for (const { id } of context.createdMenus) {
      await context.events.onMenuClicked.emit({ menuItemId: id }, { id: 9 });
    }
    await context.events.onMenuClicked.emit(
      { menuItemId: "memex-save-image", srcUrl: "https://example.com/a.png" },
      { id: 9 },
    );
    await context.events.onMenuClicked.emit({ menuItemId: "memex-ask-ai" });

    expect(context.calls).toEqual([
      "highlight 9",
      "note 9",
      "ask 9",
      "image 9 https://example.com/a.png",
    ]);
  });

  it("opens the sidebar, or the login page for a signed-out user", async () => {
    const context = setupOnboardingBackgroundLogic();
    await context.logic.initialize();
    const tab = { id: 9, url: PAGE_URL };

    await context.events.onActionClicked.emit(tab);
    context.session.userId = null;
    await context.events.onActionClicked.emit(tab);

    expect(context.calls).toEqual([
      "sidebar 9",
      `open ${getMemexUrl("/auth")}`,
    ]);
  });

  it("answers the clicks that started the service worker, once", async () => {
    const context = setupOnboardingBackgroundLogic({ holdsClicks: true });
    await context.events.onActionClicked.emit({ id: 9, url: PAGE_URL });
    await context.events.onMenuClicked.emit(
      { menuItemId: "memex-add-highlight" },
      { id: 9 },
    );
    expect(context.calls).toEqual([]);

    await context.logic.initialize();
    await settled();
    expect(context.calls.toSorted()).toEqual(["highlight 9", "sidebar 9"]);

    await context.logic.cleanup();
    expect(context.events.onActionClicked.listeners.size).toBe(0);
    expect(context.events.onMenuClicked.listeners.size).toBe(0);
  });

  it("opens a PDF tab in the Memex viewer", async () => {
    const context = setupOnboardingBackgroundLogic();
    await context.logic.initialize();

    await context.events.onActionClicked.emit({
      id: 9,
      url: "https://example.com/paper.pdf",
    });

    expect(context.calls).toEqual([
      expect.stringMatching(/^navigate 9 .*paper\.pdf/),
    ]);
  });

  it("asks for the update permission in a popup window", async () => {
    const context = setupOnboardingBackgroundLogic();

    await context.logic.requestAutoUpdatePermission();

    expect(context.calls).toEqual([
      "popup chrome-extension://memex/options.html?request_permissions=auto-update",
    ]);
  });

  it("removes each browser listener at cleanup", async () => {
    const context = setupOnboardingBackgroundLogic();
    await context.logic.initialize();
    await context.logic.setupEasyExtReload();
    const counts = () =>
      Object.values(context.events).map(({ listeners }) => listeners.size);
    expect(counts()).toEqual([1, 1, 1, 1, 1, 1, 1]);

    await context.logic.cleanup();

    expect(counts()).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });

  it("does not touch the browser when extension setup is off", async () => {
    const context = setupOnboardingBackgroundLogic({
      skipExtensionSetup: true,
    });
    await context.logic.initialize();

    expect(context.createdMenus).toEqual([]);
    expect(context.events.onInstalled.listeners.size).toBe(0);
  });

  it("reloads the current tab once after the reload command", async () => {
    const context = setupOnboardingBackgroundLogic({
      activeTabs: [{ id: 5, url: PAGE_URL }],
    });
    await context.logic.setupEasyExtReload();
    await context.events.onCommand.emit("reload");
    expect(context.calls).toEqual(["reload extension"]);

    const restarted = setupOnboardingBackgroundLogic({
      activeTabs: [{ id: 5, url: PAGE_URL }],
      storedFlags: context.storedFlags,
    });
    await restarted.logic.setupEasyExtReload();

    expect(restarted.calls).toEqual(["reload tab 5"]);
    expect(restarted.storedFlags).toEqual({});
  });
});
