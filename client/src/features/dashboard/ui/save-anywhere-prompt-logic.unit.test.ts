// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  SaveAnywherePromptLogic,
  type SaveAnywherePromptLogicDependencies,
} from "./save-anywhere-prompt-logic";

type SettingsRemote =
  SaveAnywherePromptLogicDependencies["bgModules"]["settings"];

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

const INPUTS = {
  hasUser: true,
  userId: "user-1",
  hasUsedMobileApp: false,
  hasInstalledExtension: false,
  isMobileLayout: false,
};

function setup(
  settings: Partial<SettingsRemote>,
  { isMobileApp = false }: { isMobileApp?: boolean } = {},
) {
  const logger = new MemoryLoggerService();
  const logic = new SaveAnywherePromptLogic({
    services: { logger },
    bgModules: { settings: settings as SettingsRemote },
    browserWindow: (isMobileApp
      ? { __memexHostEnvironment: NATIVE_HOST }
      : window) as Window,
    initialInputs: INPUTS,
  });
  onTestFinished(() => logic.cleanup());
  return { logic, logger };
}

describe("SaveAnywherePromptLogic", () => {
  it("offers the prompt and logs when the stored dismissal cannot be read", async () => {
    const { logic, logger } = setup({
      getLocalSetting: async () => {
        throw new Error("read failed");
      },
    });

    await logic.initialize();

    expect(logic.state).toMatchObject({
      isDismissed: false,
      loadState: "error",
    });
    expect(logger.entries).toMatchObject([
      { message: "Failed to read the save-anywhere prompt state" },
    ]);
  });

  it("does not log a failed read of a closed dashboard", async () => {
    let fail = (_error: Error) => {};
    const { logic, logger } = setup({
      getLocalSetting: () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    });

    const initialized = logic.initialize().catch(() => undefined);
    await Promise.resolve();
    const cleaned = logic.cleanup();
    fail(new Error("read failed"));
    await Promise.all([initialized, cleaned]);

    expect(logger.entries).toEqual([]);
  });

  it("logs a dismissal that is not saved, also after the dashboard closes", async () => {
    let fail = (_error: Error) => {};
    const { logic, logger } = setup({
      getLocalSetting: async () => false as never,
      setLocalSetting: () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
    });
    await logic.initialize();

    logic.dismiss();
    await logic.cleanup();
    fail(new Error("write failed"));

    await expect
      .poll(() => logger.entries)
      .toMatchObject([{ message: "Failed to hide the save-anywhere prompt" }]);
  });

  it("marks the mobile app for a user who signs in during the mark of the first user", async () => {
    const marks: PromiseWithResolvers<void>[] = [];
    const { logic, logger } = setup(
      {
        getLocalSetting: async () => false as never,
        markMobileAppSeen: () => {
          marks.push(Promise.withResolvers<void>());
          return marks.at(-1)!.promise;
        },
      },
      { isMobileApp: true },
    );
    await logic.initialize();
    expect(marks).toHaveLength(1);

    logic.receiveInputs({ ...INPUTS, userId: "user-2" });
    marks[0].reject(new Error("offline"));

    await expect.poll(() => marks.length).toBe(2);
    marks[1].resolve();
    await expect.poll(() => logic.state.mobileUsageState).toBe("success");
    expect(marks).toHaveLength(2);
    expect(logger.entries).toMatchObject([
      { message: "Failed to record mobile app usage" },
    ]);
  });
});
