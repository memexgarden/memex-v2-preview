// @vitest-environment happy-dom
import { describe, expect, it, onTestFinished } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import {
  SaveAnywherePromptLogic,
  type SaveAnywherePromptLogicDependencies,
} from "./save-anywhere-prompt-logic";

type SettingsRemote =
  SaveAnywherePromptLogicDependencies["bgModules"]["settings"];

function setup(settings: Partial<SettingsRemote>) {
  const logger = new MemoryLoggerService();
  const logic = new SaveAnywherePromptLogic({
    services: { logger },
    bgModules: { settings: settings as SettingsRemote },
    browserWindow: window,
    initialInputs: {
      hasUser: true,
      userId: "user-1",
      hasUsedMobileApp: false,
      hasInstalledExtension: false,
      isMobileLayout: false,
    },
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
});
