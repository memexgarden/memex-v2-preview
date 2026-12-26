import { describe, expect, it, vi } from "vitest";
import { InitializationCancelledError } from "@app/common/features/core/logic/logic";
import { MemoryLoggerService } from "@app/common/features/core/services/memory-logger-service";
import { KeyDisplayLogic } from "./logic";

function setupTest(keys: string[]) {
  const logger = new MemoryLoggerService();
  const logic = new KeyDisplayLogic({
    bgModules: null,
    logger,
    initialInputs: { keys },
  });
  return { logic, logger };
}

describe("KeyDisplayLogic", () => {
  it("finishes cleanup while the keyboard library is still loading", async () => {
    const started = Promise.withResolvers<void>();
    const load = Promise.withResolvers<void>();
    vi.doMock("@sofie-automation/sorensen", async (importOriginal) => {
      started.resolve();
      await load.promise;
      return importOriginal();
    });
    const { logic } = setupTest(["KeyK"]);
    try {
      const initialized = expect(logic.initialize()).rejects.toBeInstanceOf(
        InitializationCancelledError,
      );
      await started.promise;
      await logic.cleanup();
      await initialized;
      expect(logic.state.formattedKeys).toEqual([]);
    } finally {
      load.resolve();
      vi.doUnmock("@sofie-automation/sorensen");
    }
  });

  it("shows the raw shortcut and logs a platform lookup failure", async () => {
    const keys = ["ControlLeft", "ArrowDown"];
    const { logic, logger } = setupTest(keys);
    const error = new Error("Platform unavailable");
    vi.stubGlobal("navigator", {
      get platform() {
        throw error;
      },
    });
    try {
      await logic.initialize();
      expect(logic.state.formattedKeys).toEqual(keys);
      expect(logic.state.formatKeysState).toBe("error");
      expect(logger.entries).toContainEqual({
        level: "error",
        message: "key-display:format-keys",
        fields: { error },
      });
    } finally {
      vi.unstubAllGlobals();
      await logic.cleanup();
    }
  });
});
