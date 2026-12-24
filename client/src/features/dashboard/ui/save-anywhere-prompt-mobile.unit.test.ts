import { expect, it, onTestFinished, vi } from "vitest";
import { hydrateUserSettingsFromStorage } from "@app/common/features/core/utils/settings/user-settings-serialization";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SaveAnywherePromptLogic } from "./save-anywhere-prompt-logic";

const NATIVE_HOST = {
  presentation: "touch",
  deviceType: "phone",
  capabilities: {
    nativeShell: true,
    nativeOAuth: true,
    nativePurchases: true,
    nativeRestorePurchases: true,
    nativeShare: true,
    nativeBrowser: true,
  },
};

it("marks the mobile app for a user who signs in during the mark of the first user", async () => {
  const app = await setupSharedReadApp();
  const { logger, sql, firstUser, secondUser } = app;
  const inputs = {
    hasUser: true,
    userId: firstUser.id,
    hasUsedMobileApp: false,
    hasInstalledExtension: false,
    isMobileLayout: false,
  };
  const logic = new SaveAnywherePromptLogic({
    services: { logger },
    bgModules: app.bgModules,
    browserWindow: { __memexHostEnvironment: NATIVE_HOST } as never,
    initialInputs: inputs,
  });
  onTestFinished(() => logic.cleanup());
  const storedMark = async (userId: string) => {
    const { rows } = await sql.query<{ settings: Record<string, unknown> }>(
      "select settings from public.user_profiles where id = $1",
      [userId],
    );
    return hydrateUserSettingsFromStorage(rows[0].settings).mobileApp.config
      .lastSeenAt;
  };
  const firstMark = app.holdNext("memex_get_current_user_settings");
  await logic.initialize();
  await firstMark.reached;

  await app.switchTo(app.second);
  logic.receiveInputs({ ...inputs, userId: secondUser.id });
  firstMark.fail(new TypeError("Failed to fetch"));

  await vi.waitFor(
    async () =>
      expect(await storedMark(secondUser.id)).toEqual(expect.any(String)),
    { timeout: 5000 },
  );
  await vi.waitFor(() => expect(logic.state.mobileUsageState).toBe("success"));
  expect(await storedMark(firstUser.id)).toBeFalsy();
  expect(
    logger.entries.filter(
      ({ message }) => message === "Failed to record mobile app usage",
    ),
  ).toHaveLength(1);
}, 30_000);
