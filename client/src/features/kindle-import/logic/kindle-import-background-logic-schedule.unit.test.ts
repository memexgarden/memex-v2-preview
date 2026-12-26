import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import {
  ALARM_ENABLED_KEY,
  ALARM_NAME,
  createKindleImportBackgroundLogic,
  settled,
  userSettingsWithKindle,
} from "./test-kindle-import-background-logic";

/** The real accounts, settings and alarm flag. The browser is a double. */
async function setup({ enabled }: { enabled: boolean }) {
  const app = await setupSharedReadApp();
  await Effect.runPromise(
    app.storage.user.setUserSettings(
      app.first.user.id,
      userSettingsWithKindle({ enabled }),
    ),
  );
  const kindle = createKindleImportBackgroundLogic({
    app,
    featureEnabled: true,
  });
  await kindle.logic.initialize();
  return { ...app, ...kindle };
}

type KindleApp = Awaited<ReturnType<typeof setup>>;

describe("KindleImportBackgroundLogic schedule", { timeout: 30_000 }, () => {
  it.each([
    {
      name: "the settings read",
      failNext: async ({ holdNext }: KindleApp) => {
        const read = holdNext("user_profiles");
        await read.reached;
        read.fail(new Error("Start failed"));
      },
    },
    {
      name: "the alarm",
      failNext: async ({ browser }: KindleApp) => {
        browser.service.scheduleAlarm.mockImplementationOnce(() => {
          throw new Error("Start failed");
        });
      },
    },
  ])(
    "reports a start that fails at $name and schedules on the next start",
    async ({ failNext }) => {
      const app = await setup({ enabled: true });
      const { logic, browser, captureError, events } = app;
      const failed = failNext(app);

      await logic.refreshForCurrentUser();

      await failed;
      expect(captureError).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: expect.stringContaining("Start failed"),
        }),
        { context: "kindle-import:start-schedule", errorClass: "yellow" },
      );
      expect(events.at(-1)?.state.lastError).toContain("Start failed");
      expect(browser.alarms.size).toBe(0);

      await logic.refreshForCurrentUser();
      expect(browser.alarms.has(ALARM_NAME)).toBe(true);
      expect(captureError).toHaveBeenCalledOnce();
    },
  );

  it("reports an alarm when the browser refuses its disabled flag", async () => {
    const { logic, browser, captureError, alarmStorageItems } = await setup({
      enabled: false,
    });
    const error = new Error("Storage is full");
    // The items are the storage area of the browser.
    vi.spyOn(alarmStorageItems, "set").mockImplementationOnce(() => {
      throw error;
    });

    browser.fireAlarm(ALARM_NAME);

    await vi.waitFor(() =>
      expect(captureError).toHaveBeenCalledExactlyOnceWith(error, {
        context: "kindle-import:alarm",
        errorClass: "yellow",
      }),
    );
    expect(logic.state.lastError).toBe("Storage is full");
    expect(alarmStorageItems.has(ALARM_ENABLED_KEY)).toBe(false);
  });

  it("does not schedule the next account with the settings of the last one", async () => {
    const app = await setup({ enabled: true });
    const { logic, browser, captureError } = app;
    const read = app.holdNext("user_profiles");
    const refreshing = logic.refreshForCurrentUser();
    await read.reached;
    await app.switchTo(app.second);
    read.release();

    await refreshing;
    await settled();

    expect(browser.alarms.size).toBe(0);
    expect(logic.state.settings).toBeNull();
    expect(captureError).not.toHaveBeenCalled();
  });
});
