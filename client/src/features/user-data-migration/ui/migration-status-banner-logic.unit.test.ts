// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import { MigrationStatusBannerLogic } from "./migration-status-banner-logic";

const COMPLETED: SelfServeMigrationStatus = {
  runId: "run-1",
  status: "completed",
  stage: "completed",
  initialCutoffAt: "2026-01-01T00:00:00.000Z",
  finalDeltaCutoffAt: "2026-01-01T01:00:00.000Z",
  queuedAt: "2026-01-01T00:00:00.000Z",
  startedAt: "2026-01-01T00:00:10.000Z",
  completedAt: "2026-01-01T01:00:00.000Z",
  failedAt: null,
  dismissedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T01:00:00.000Z",
  supportReference: "ref-1",
};

function createLogic() {
  const dismissal = Promise.withResolvers<void>();
  const auth = {
    getSelfServeMigrationStatus: vi.fn(async () => ({ status: COMPLETED })),
    dismissSelfServeMigration: vi.fn(() => dismissal.promise),
  };
  const onVisibilityChange = vi.fn();
  const logic = new MigrationStatusBannerLogic({
    auth,
    initialInputs: { onVisibilityChange },
  } as never);
  return { logic, dismissal, onVisibilityChange };
}

describe("MigrationStatusBannerLogic dismiss", () => {
  it("hides the banner after the dismissal", async () => {
    const { logic, dismissal, onVisibilityChange } = createLogic();
    await logic.initialize();
    const dismissed = logic.dismiss();
    dismissal.resolve();
    await dismissed;

    expect(logic.state.status).toBeNull();
    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
    await logic.cleanup();
  });

  it("does not call the owner again when the page closes during the dismissal", async () => {
    const { logic, dismissal, onVisibilityChange } = createLogic();
    await logic.initialize();
    const dismissed = logic.dismiss();

    await logic.cleanup();
    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
    dismissal.resolve();
    await dismissed;

    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
  });

  it("hides a restarted banner when the dismissal of the earlier run ends", async () => {
    const { logic, dismissal, onVisibilityChange } = createLogic();
    await logic.initialize();
    const dismissed = logic.dismiss();

    await logic.cleanup();
    await logic.initialize();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
    dismissal.resolve();
    await dismissed;

    expect(logic.state.status).toBeNull();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
    await logic.cleanup();
  });
});
