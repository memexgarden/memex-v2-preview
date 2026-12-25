import { describe, expect, it, vi } from "vitest";
import {
  ALARM_ENABLED_KEY,
  ALARM_NAME,
  LIBRARY_SEARCH_API_PREFIX,
  NOTEBOOK_URL,
  createKindleImportBackgroundLogic,
  kindleSettings,
  settled,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

type Kindle = ReturnType<typeof createKindleImportBackgroundLogic>;

const BRIDGE_SENDER = { url: "https://memex.garden/dashboard" };
const FORCE_SYNC = "FORCE_KINDLE_IMPORT_SYNC";
const START_LOGIN = "START_KINDLE_IMPORT_LOGIN";

describe("KindleImportBackgroundLogic runtime messages", () => {
  it("answers the window context message with the popup state of the sender window", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic();
    await logic.initialize();

    expect(
      browser.sendMessage(
        { type: "MEMEX_KINDLE_IMPORT_WINDOW_CONTEXT" },
        { tab: { windowId: 77 } as chrome.tabs.Tab },
      ),
    ).toEqual({ results: [true, false], responses: [{ isPopup: true }] });
    expect(
      browser.sendMessage({ type: "MEMEX_KINDLE_IMPORT_WINDOW_CONTEXT" }, {}),
    ).toEqual({ results: [false, false], responses: [{ isPopup: false }] });
  });

  it("ignores messages of other types", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic();
    await logic.initialize();

    expect(browser.sendMessage({ type: "SOMETHING_ELSE" })).toEqual({
      results: [false, false],
      responses: [],
    });
  });

  it("saves the period selected in the sync popup and resumes the sync", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle(),
    });
    await logic.initialize();

    const sent = browser.sendMessage({
      type: "MEMEX_KINDLE_IMPORT_PERIOD_SELECTED",
      syncsPerDay: 2,
    });
    await settled();

    expect(sent).toEqual({
      results: [true, false],
      responses: [{ status: "success" }],
    });
    expect(logic.state.settings).toEqual(
      kindleSettings({ enabled: true, syncsPerDay: 2 }),
    );
    expect(browser.alarms.get(ALARM_NAME)).toBe(720);
  });

  it("saves four syncs a day when the period message has no value", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({ syncsPerDay: 2 }),
    });
    await logic.initialize();

    const sent = browser.sendMessage({
      type: "MEMEX_KINDLE_IMPORT_PERIOD_SELECTED",
    });
    await settled();

    expect(sent.responses).toEqual([{ status: "success" }]);
    expect(logic.state.settings).toEqual(
      kindleSettings({ enabled: true, syncsPerDay: 4 }),
    );
    expect(browser.alarms.get(ALARM_NAME)).toBe(360);
  });

  it("answers the period message with the save error", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      userId: null,
    });
    await logic.initialize();

    const sent = browser.sendMessage({
      type: "MEMEX_KINDLE_IMPORT_PERIOD_SELECTED",
    });
    await settled();

    expect(sent.responses).toEqual([
      { status: "error", message: "No current user" },
    ]);
  });

  it("refuses the bridge commands from a sender that is not a Memex instance", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic();
    await logic.initialize();

    for (const type of [FORCE_SYNC, START_LOGIN]) {
      expect(
        browser.sendMessage({ type }, { url: "https://example.com/" }),
      ).toEqual({
        results: [false, false],
        responses: [
          {
            status: "error",
            message: "Sender is not a configured Memex instance",
          },
        ],
      });
    }
    expect(browser.calls).toEqual([]);
  });

  it("starts the login flow for a bridge command", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle(),
    });
    await logic.initialize();

    const sent = browser.sendMessage(
      { type: START_LOGIN, marketplaceDomain: "amazon.de", syncsPerDay: 1 },
      BRIDGE_SENDER,
    );
    await settled();

    expect(sent).toEqual({
      results: [false, true],
      responses: [{ status: "success" }],
    });
    expect(browser.calls).toEqual([
      "login-tab https://read.amazon.de/notebook",
    ]);
    expect(logic.state.settings).toEqual(
      kindleSettings({ marketplaceDomain: "amazon.de", syncsPerDay: 1 }),
    );
  });

  it("reports a failed login flow to the bridge", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle(),
    });
    browser.service.createLoginTab.mockRejectedValueOnce(
      new Error("Kindle login tab could not be opened"),
    );
    await logic.initialize();

    const sent = browser.sendMessage({ type: START_LOGIN }, BRIDGE_SENDER);
    await settled();

    expect(sent.responses).toEqual([
      { status: "error", message: "Kindle login tab could not be opened" },
    ]);
  });

  it("runs a sync for the force sync bridge command and reports its failure", async () => {
    const { logic, browser, captureError } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle(),
      canUsePopupDomSync: false,
      fetchRoutes: {
        [LIBRARY_SEARCH_API_PREFIX]: { status: 401, body: "" },
      },
    });
    await logic.initialize();

    const sent = browser.sendMessage(
      { type: FORCE_SYNC, marketplaceDomain: "amazon.com" },
      BRIDGE_SENDER,
    );
    await settled();
    await settled();

    expect(sent).toEqual({
      results: [false, true],
      responses: [
        { status: "error", message: "Kindle session is not authorized" },
      ],
    });
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(logic.state).toMatchObject({
      isSyncing: false,
      needsReauth: true,
      lastError: "Kindle session is not authorized",
    });
  });

  it("cleanup removes the alarm and message listeners", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic();
    await logic.initialize();
    expect(browser.alarmListenerCount()).toBe(1);
    expect(browser.messageListenerCount()).toBe(2);

    await logic.cleanup();

    expect(browser.alarmListenerCount()).toBe(0);
    expect(browser.messageListenerCount()).toBe(0);
  });
});

describe("KindleImportBackgroundLogic startup and alarm", () => {
  it("refreshForCurrentUser does nothing when the Kindle feature is off", async () => {
    const { logic, browser, events } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({ enabled: true }),
    });
    await logic.initialize();

    await logic.refreshForCurrentUser();

    expect(browser.service.hasAlarm).not.toHaveBeenCalled();
    expect(browser.alarms.size).toBe(0);
    expect(events).toEqual([]);
  });

  it("refreshForCurrentUser schedules a missing alarm from the stored settings", async () => {
    const { logic, browser, events } = createKindleImportBackgroundLogic({
      featureEnabled: true,
      storedSettings: userSettingsWithKindle({ enabled: true, syncsPerDay: 8 }),
    });
    await logic.initialize();

    await logic.refreshForCurrentUser();

    expect(browser.alarms.get(ALARM_NAME)).toBe(180);
    expect(logic.state.settings).toEqual(
      kindleSettings({ enabled: true, syncsPerDay: 8 }),
    );
    expect(events.map((event) => event.state.settings?.syncsPerDay)).toEqual([
      8,
    ]);
  });

  it("refreshForCurrentUser keeps an existing alarm and respects a stored disabled flag", async () => {
    const existing = createKindleImportBackgroundLogic({
      featureEnabled: true,
      storedSettings: userSettingsWithKindle({ enabled: true }),
    });
    existing.browser.alarms.set(ALARM_NAME, 999);
    await existing.logic.initialize();
    await existing.logic.refreshForCurrentUser();
    expect(existing.browser.alarms.get(ALARM_NAME)).toBe(999);
    expect(existing.deps.storage.user.getUserSettings).not.toHaveBeenCalled();

    const disabled = createKindleImportBackgroundLogic({
      featureEnabled: true,
      storedAlarmEnabled: false,
      storedSettings: userSettingsWithKindle({ enabled: true }),
    });
    await disabled.logic.initialize();
    await disabled.logic.refreshForCurrentUser();
    expect(disabled.browser.alarms.size).toBe(0);
    expect(disabled.deps.storage.user.getUserSettings).not.toHaveBeenCalled();
  });

  it("refreshForCurrentUser leaves a signed-out user without a schedule", async () => {
    const { logic, events } = createKindleImportBackgroundLogic({
      featureEnabled: true,
      userId: null,
    });
    await logic.initialize();

    await logic.refreshForCurrentUser();

    expect(logic.state.lastError).toBeNull();
    expect(events).toEqual([]);
  });

  it.each([
    [
      "the settings read",
      (kindle: Kindle, error: Error) =>
        kindle.deps.storage.user.getUserSettings.mockRejectedValueOnce(error),
    ],
    [
      "the alarm",
      (kindle: Kindle, error: Error) =>
        kindle.browser.service.scheduleAlarm.mockImplementationOnce(() => {
          throw error;
        }),
    ],
  ])(
    "reports a start that fails at %s and schedules on the next start",
    async (_name, failNext) => {
      const kindle = createKindleImportBackgroundLogic({
        featureEnabled: true,
        storedSettings: userSettingsWithKindle({ enabled: true }),
      });
      const { logic, browser, captureError, events } = kindle;
      const error = new Error("Start failed");
      failNext(kindle, error);
      await logic.initialize();

      await logic.refreshForCurrentUser();

      expect(captureError).toHaveBeenCalledExactlyOnceWith(error, {
        context: "kindle-import:start-schedule",
        errorClass: "yellow",
      });
      expect(events.at(-1)?.state.lastError).toBe("Start failed");
      expect(browser.alarms.size).toBe(0);

      await logic.refreshForCurrentUser();
      expect(browser.alarms.has(ALARM_NAME)).toBe(true);
      expect(captureError).toHaveBeenCalledOnce();
    },
  );

  it("reports an alarm that cannot store its disabled flag", async () => {
    const { logic, browser, captureError, deps } =
      createKindleImportBackgroundLogic({
        storedSettings: userSettingsWithKindle({ enabled: false }),
      });
    const error = new Error("Storage is full");
    vi.spyOn(deps.alarmStorage, "setEnabled").mockRejectedValueOnce(error);
    await logic.initialize();

    browser.fireAlarm(ALARM_NAME);
    await settled();

    expect(captureError).toHaveBeenCalledExactlyOnceWith(error, {
      context: "kindle-import:alarm",
      errorClass: "yellow",
    });
    expect(logic.state.lastError).toBe("Storage is full");
  });

  it("refreshForCurrentUser records a failed profile read as the last error", async () => {
    const { logic, deps, events } = createKindleImportBackgroundLogic();
    deps.getCurrentUserProfile.mockRejectedValueOnce(
      new Error("Profile cache unavailable"),
    );
    await logic.initialize();

    await logic.refreshForCurrentUser();

    expect(logic.state.lastError).toBe("Profile cache unavailable");
    expect(events.map((event) => event.state.lastError)).toEqual([
      "Profile cache unavailable",
    ]);
  });

  it("the alarm clears itself when the stored settings are disabled", async () => {
    const { logic, browser, alarmStorageItems } =
      createKindleImportBackgroundLogic({
        storedSettings: userSettingsWithKindle({ enabled: false }),
      });
    browser.alarms.set(ALARM_NAME, 360);
    await logic.initialize();

    browser.fireAlarm(ALARM_NAME);
    await settled();

    expect(browser.alarms.has(ALARM_NAME)).toBe(false);
    expect(alarmStorageItems.get(ALARM_ENABLED_KEY)).toBe(false);
    expect(browser.calls).toEqual([]);
  });

  it("the alarm records a settings failure as the last error", async () => {
    const { logic, browser, captureError, events } =
      createKindleImportBackgroundLogic({ userId: null });
    await logic.initialize();

    browser.fireAlarm(ALARM_NAME);
    await settled();

    expect(captureError).not.toHaveBeenCalled();
    expect(logic.state.lastError).toBe("No current user");
    expect(events.at(-1)?.state.lastError).toBe("No current user");
  });

  it("the alarm runs a sync for enabled settings and records its failure", async () => {
    const { logic, browser, http } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({
        enabled: true,
        marketplaceDomain: "amazon.com",
      }),
    });
    browser.service.createSyncPopup.mockRejectedValueOnce(
      new Error("Popup windows are blocked"),
    );
    await logic.initialize();

    browser.fireAlarm(ALARM_NAME);
    await settled();
    await settled();

    expect(browser.service.createSyncPopup).toHaveBeenCalledWith(
      "https://read.amazon.com/kindle-library",
    );
    expect(http.requests).toEqual([]);
    expect(logic.state).toMatchObject({
      isSyncing: false,
      lastError: "Popup windows are blocked",
      needsReauth: false,
    });
    expect(logic.state.settings?.status).toBe("error");
  });

  it("the alarm skips the sync while the Kindle session needs a new sign-in", async () => {
    const { logic, browser } = createKindleImportBackgroundLogic({
      storedSettings: userSettingsWithKindle({ enabled: true }),
      fetchRoutes: {
        [LIBRARY_SEARCH_API_PREFIX]: {
          body: JSON.stringify({ itemsList: [] }),
        },
      },
    });
    browser.notebookResponses.push({
      type: "MEMEX_KINDLE_IMPORT_NOTEBOOK_DOM_RESPONSE",
      status: "success",
      payload: { books: [], annotations: [], loggedOut: true },
    });
    await logic.initialize();
    await logic.manualSync().catch(() => undefined);
    expect(logic.state.needsReauth).toBe(true);
    browser.service.createSyncPopup.mockClear();

    browser.fireAlarm(ALARM_NAME);
    await settled();

    expect(browser.service.createSyncPopup).not.toHaveBeenCalled();
    expect(browser.calls.at(-1)).toBe("close 77");
    expect(browser.calls).toContain(`navigate 78 ${NOTEBOOK_URL}`);
  });
});
