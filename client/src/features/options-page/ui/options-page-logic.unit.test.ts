// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { setupSettingsBackgroundLogic } from "@/features/settings/logic/test-settings-background-logic";
import { OptionsPageLogic } from "./options-page-logic";

/** The page on the real settings background, with a stored dark theme. */
async function createLogic({ failedReads }: { failedReads: number }) {
  const settings = setupSettingsBackgroundLogic();
  await settings.logic.setLocalSetting("ui-theme", "dark");
  for (let i = 0; i < failedReads; i += 1) {
    settings.readLocalStorage.mockRejectedValueOnce(
      new Error("browser storage is not ready"),
    );
  }
  const logic = new OptionsPageLogic({
    logger: new MemoryLoggerService(),
    bgModules: { settings: settings.logic },
  } as never);
  return { logic, readLocalStorage: settings.readLocalStorage };
}

describe("OptionsPageLogic theme", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tries again until the stored theme can be read", async () => {
    const { logic } = await createLogic({ failedReads: 2 });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(199);
    expect(logic.state.initialTheme).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(logic.state.initialTheme).toBe("dark");
    await logic.cleanup();
  });

  it("uses the default theme after five failed reads", async () => {
    vi.spyOn(window, "matchMedia").mockReturnValue({
      matches: false,
    } as MediaQueryList);
    const { logic } = await createLogic({ failedReads: 5 });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(499);
    expect(logic.state.initialTheme).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(logic.state.initialTheme).toBe("light");
    await logic.cleanup();
    vi.restoreAllMocks();
  });

  it("stops the reads when the page closes", async () => {
    const { logic, readLocalStorage } = await createLogic({ failedReads: 5 });
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(readLocalStorage).toHaveBeenCalledTimes(1);
  });
});
