import { afterEach, describe, expect, it, vi } from "vitest";
import { lazyBackgroundModule } from "@/features/core/live/background-worker/lazy-module";
import {
  ALARM_ENABLED_KEY,
  ALARM_NAME,
  NOTEBOOK_URL,
  createKindleImportBackgroundLogic,
  kindleSettings,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

afterEach(() => {
  vi.useRealTimers();
});

describe("KindleImportBackgroundLogic settings", () => {
  it("getStatus merges the stored Kindle settings over the defaults and does not change state", async () => {
    const { logic, events } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({
        enabled: true,
        syncsPerDay: 2,
        marketplaceDomain: "amazon.de",
      }),
    });
    await logic.initialize();

    const status = await logic.getStatus();

    expect(status).toEqual({
      isSyncing: false,
      settings: kindleSettings({
        enabled: true,
        syncsPerDay: 2,
        marketplaceDomain: "amazon.de",
      }),
      needsReauth: false,
      lastError: null,
    });
    expect(logic.state).toEqual({
      isSyncing: false,
      settings: null,
      needsReauth: false,
      lastError: null,
    });
    expect(events).toEqual([]);
  });

  it("getStatus rejects without a signed-in user", async () => {
    const { logic } = createKindleImportBackgroundLogic({ userId: null });
    await logic.initialize();

    await expect(logic.getStatus()).rejects.toThrow("No current user");
  });

  it("updateSettings saves the merged settings, schedules the alarm and emits the state", async () => {
    const { logic, events, browser, getStoredSettings, alarmStorageItems } =
      createKindleImportBackgroundLogic({ storedSettings: null });
    await logic.initialize();

    const result = await logic.updateSettings({
      enabled: true,
      syncsPerDay: 3,
      marketplaceDomain: "https://www.Amazon.co.uk/",
    });

    const expected = kindleSettings({
      enabled: true,
      syncsPerDay: 3,
      marketplaceDomain: "amazon.co.uk",
    });
    expect(result).toEqual(expected);
    expect(getStoredSettings()?.kindleImport).toEqual({
      ...userSettingsWithKindle().kindleImport,
      config: expected,
    });
    expect(alarmStorageItems.get(ALARM_ENABLED_KEY)).toBe(true);
    expect([...browser.alarms]).toEqual([[ALARM_NAME, 480]]);
    expect(logic.state.settings).toEqual(expected);
    expect(events).toEqual([
      {
        type: "statusChanged",
        state: {
          isSyncing: false,
          settings: expected,
          needsReauth: false,
          lastError: null,
        },
      },
    ]);
  });

  it("updateSettings clamps syncs per day and keeps the alarm period at least one hour", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({ enabled: true }),
    });
    await logic.initialize();

    const many = await logic.updateSettings({ syncsPerDay: 30.2 });
    expect(many.syncsPerDay).toBe(24);
    expect(browser.alarms.get(ALARM_NAME)).toBe(60);

    const few = await logic.updateSettings({ syncsPerDay: 0.2 });
    expect(few.syncsPerDay).toBe(1);
    expect(browser.alarms.get(ALARM_NAME)).toBe(1440);

    const invalid = await logic.updateSettings({ syncsPerDay: Number.NaN });
    expect(invalid.syncsPerDay).toBe(4);
    expect(browser.alarms.get(ALARM_NAME)).toBe(360);
  });

  it("updateSettings keeps existing values when the input leaves them out and clears the domain on null", async () => {
    const { logic } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({
        enabled: true,
        syncsPerDay: 6,
        marketplaceDomain: "amazon.fr",
        lastSyncAt: "2026-12-01T10:00:00.000Z",
        status: "success",
        errorMessage: null,
      }),
    });
    await logic.initialize();

    const kept = await logic.updateSettings({});
    expect(kept).toEqual(
      kindleSettings({
        enabled: true,
        syncsPerDay: 6,
        marketplaceDomain: "amazon.fr",
        lastSyncAt: "2026-12-01T10:00:00.000Z",
        status: "success",
      }),
    );

    const cleared = await logic.updateSettings({
      marketplaceDomain: null,
      status: "error",
      errorMessage: "Kindle request failed (500)",
      lastSyncAt: null,
    });
    expect(cleared).toEqual(
      kindleSettings({
        enabled: true,
        syncsPerDay: 6,
        marketplaceDomain: null,
        lastSyncAt: null,
        status: "error",
        errorMessage: "Kindle request failed (500)",
      }),
    );
  });

  it("pause clears the alarm and resume schedules it again", async () => {
    const { logic, browser, alarmStorageItems } =
      createKindleImportBackgroundLogic({
        storedSettings: userSettingsWithKindle({
          enabled: true,
          syncsPerDay: 4,
        }),
      });
    await logic.initialize();
    await logic.resume();
    expect(browser.alarms.get(ALARM_NAME)).toBe(360);

    const paused = await logic.pause();

    expect(paused.enabled).toBe(false);
    expect(browser.alarms.has(ALARM_NAME)).toBe(false);
    expect(alarmStorageItems.get(ALARM_ENABLED_KEY)).toBe(false);

    const resumed = await logic.resume();
    expect(resumed.enabled).toBe(true);
    expect(browser.alarms.get(ALARM_NAME)).toBe(360);
    expect(alarmStorageItems.get(ALARM_ENABLED_KEY)).toBe(true);
  });

  it("updateSettings stores the alarm flag but schedules nothing without the alarms API", async () => {
    const { logic, browser, alarmStorageItems } =
      createKindleImportBackgroundLogic({
        storedSettings: userSettingsWithKindle(),
        canScheduleAlarm: false,
      });
    await logic.initialize();

    await logic.updateSettings({ enabled: true });

    expect(alarmStorageItems.get(ALARM_ENABLED_KEY)).toBe(true);
    expect(browser.service.scheduleAlarm).not.toHaveBeenCalled();
    expect(browser.service.clearAlarm).not.toHaveBeenCalled();
  });

  it("startLoginFlow saves the domain and sync period, then opens the Notebook sign-in tab", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({
        marketplaceDomain: "amazon.de",
      }),
    });
    await logic.initialize();

    const settings = await logic.startLoginFlow({ syncsPerDay: 2 });

    expect(settings).toEqual(
      kindleSettings({ marketplaceDomain: "amazon.com", syncsPerDay: 2 }),
    );
    expect(browser.calls).toEqual([`login-tab ${NOTEBOOK_URL}`]);

    await logic.startLoginFlow({ marketplaceDomain: "www.amazon.co.jp" });
    expect(browser.calls.at(-1)).toBe(
      "login-tab https://read.amazon.co.jp/notebook",
    );
    expect(logic.state.settings?.syncsPerDay).toBe(4);
  });

  it("startLoginFlow uses the domain of the state settings when the input has none", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({
        marketplaceDomain: "amazon.de",
      }),
    });
    await logic.initialize();
    await logic.updateSettings({});

    await logic.startLoginFlow();

    expect(browser.calls).toEqual([
      "login-tab https://read.amazon.de/notebook",
    ]);
  });

  it("enrichClippingBookMetadata calls the enrichment function only for a non-empty list", async () => {
    const enrichedBooks = [
      {
        clientBookKey: "thinking-fast-and-slow",
        title: "Thinking, Fast and Slow",
        authors: ["Daniel Kahneman"],
        isbn_13: ["9780374533557"],
      },
    ];
    const { logic, enrichRequests } = createKindleImportBackgroundLogic({
      enrichedBooks,
    });
    await logic.initialize();

    expect(await logic.enrichClippingBookMetadata({ books: [] })).toEqual({
      books: [],
    });
    expect(enrichRequests).toEqual([]);

    const candidates = [
      {
        clientBookKey: "thinking-fast-and-slow",
        title: "Thinking, Fast and Slow",
        authors: ["Daniel Kahneman"],
      },
    ];
    expect(
      await logic.enrichClippingBookMetadata({ books: candidates }),
    ).toEqual({ books: enrichedBooks });
    expect(enrichRequests).toEqual([{ books: candidates, enrich: true }]);
  });

  it("enrichClippingBookMetadata returns an empty list when the response has no books", async () => {
    const { logic } = createKindleImportBackgroundLogic({
      enrichedBooks: undefined,
    });
    await logic.initialize();

    expect(
      await logic.enrichClippingBookMetadata({
        books: [{ clientBookKey: "a", title: "Thinking, Fast and Slow" }],
      }),
    ).toEqual({ books: [] });
  });

  it("the remote methods work through the lazy RPC module receiver", async () => {
    const harness = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({ enabled: true }),
    });
    const lazy = lazyBackgroundModule(
      { captureError: vi.fn() },
      async () => harness.logic,
      {
        getStatus: "call",
        startLoginFlow: "call",
        manualSync: "call",
        manualSyncFromNotebookDom: "call",
        updateSettings: "call",
        enrichClippingBookMetadata: "call",
        pause: "call",
        resume: "call",
      },
    );

    const paused = await lazy.module.remoteInterface.pause();

    expect(paused.enabled).toBe(false);
    expect(harness.logic.state.settings).toEqual(paused);
    expect((await lazy.module.remoteInterface.getStatus()).settings).toEqual(
      paused,
    );
    expect(harness.browser.alarms.has(ALARM_NAME)).toBe(false);
  });
});
