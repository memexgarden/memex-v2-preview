// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { OptionsPageLogic } from "./options-page-logic";

/** The theme read of the worker, which fails for the first `failures` calls. */
function createLogic(failures: number) {
  let reads = 0;
  const logic = new OptionsPageLogic({
    logger: new MemoryLoggerService(),
    bgModules: {
      settings: {
        getLocalSetting: async () => {
          reads += 1;
          if (reads <= failures) throw new Error("worker is not ready");
          return "dark";
        },
      },
    },
  } as never);
  return { logic, reads: () => reads };
}

describe("OptionsPageLogic theme", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("tries again until the worker returns the stored theme", async () => {
    const { logic, reads } = createLogic(2);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(200);

    expect(logic.state.initialTheme).toBe("dark");
    expect(reads()).toBe(3);
    await logic.cleanup();
  });

  it("uses the default theme after five failed reads", async () => {
    const { logic, reads } = createLogic(5);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(499);
    expect(logic.state.initialTheme).toBeNull();
    await vi.advanceTimersByTimeAsync(1);

    expect(["light", "dark"]).toContain(logic.state.initialTheme);
    expect(reads()).toBe(5);
    await logic.cleanup();
  });

  it("stops the reads when the page closes", async () => {
    const { logic, reads } = createLogic(5);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    await vi.advanceTimersByTimeAsync(1_000);

    expect(reads()).toBe(1);
  });
});
