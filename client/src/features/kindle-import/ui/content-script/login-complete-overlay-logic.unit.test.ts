// @vitest-environment happy-dom
import { expect, it, onTestFinished, vi } from "vitest";
import { toastManager } from "@/features/core/ui/coss/toast";
import { LoginCompleteOverlayLogic } from "./login-complete-overlay-logic";

type Deps = ConstructorParameters<typeof LoginCompleteOverlayLogic>[0];

it("reports a first sync whose owner cannot record the start", async () => {
  const addToast = vi.spyOn(toastManager, "add");
  onTestFinished(() => addToast.mockRestore());
  const emitDetached = vi.fn();
  const deps = {
    services: { logger: { error: vi.fn(), warn: vi.fn() } },
    browserWindow: window,
    bgModules: {
      errorHandling: { events: { emitDetached } },
      kindleImport: {
        getStatus: async () => ({ settings: null }),
        updateSettings: async () => {},
      },
    },
    initialInputs: {
      marketplaceDomain: "amazon.com",
      onClose: vi.fn(),
      onFirstSyncStarted: () => {
        throw new Error("The Kindle notebook is closed");
      },
    },
  } as unknown as Deps;
  const logic = new LoginCompleteOverlayLogic(deps);
  onTestFinished(() => logic.cleanup());
  await logic.initialize();

  logic.startFirstSync();

  await expect.poll(() => logic.state.startSyncState).toBe("error");
  expect(logic.state.startSyncError).toBe("The Kindle notebook is closed");
  expect(emitDetached).toHaveBeenCalledOnce();
  expect(addToast).toHaveBeenCalledWith(
    expect.objectContaining({ description: "The Kindle notebook is closed" }),
  );
});
