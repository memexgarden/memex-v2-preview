// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import { createAuthBackground } from "@/features/auth/utils/test-auth-background";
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
  const { logic: auth, server, deps } = createAuthBackground();
  const endpoint = "self-serve-user-data-migration";
  const respond = (
    status: SelfServeMigrationStatus | Promise<SelfServeMigrationStatus>,
  ) => {
    server.functionResults[endpoint] = Promise.resolve(status).then(
      (status) => ({ status }),
    );
  };
  respond(COMPLETED);
  const onVisibilityChange = vi.fn();
  const logic = new MigrationStatusBannerLogic({
    auth: auth.remoteInterface,
    initialInputs: { onVisibilityChange },
  });
  const dismiss = () => {
    vi.spyOn(deps.services.cloudFunctions, "callFunction").mockReturnValueOnce(
      dismissal.promise.then(() => ({ status: null })),
    );
    return logic.dismiss();
  };
  return { logic, dismissal, onVisibilityChange, dismiss, respond };
}

describe("MigrationStatusBannerLogic dismiss", () => {
  it("hides the banner after the dismissal", async () => {
    const { logic, dismissal, onVisibilityChange, dismiss } = createLogic();
    await logic.initialize();
    const dismissed = dismiss();
    dismissal.resolve();
    await dismissed;

    expect(logic.state.status).toBeNull();
    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
    await logic.cleanup();
  });

  it("does not call the owner again when the page closes during the dismissal", async () => {
    const { logic, dismissal, onVisibilityChange, dismiss } = createLogic();
    await logic.initialize();
    const dismissed = dismiss();

    await logic.cleanup();
    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
    dismissal.resolve();
    await dismissed;

    expect(onVisibilityChange.mock.calls).toEqual([[true], [false]]);
  });

  it("hides a restarted banner when the dismissal of the earlier run ends", async () => {
    const { logic, dismissal, onVisibilityChange, dismiss } = createLogic();
    await logic.initialize();
    const dismissed = dismiss();

    await logic.cleanup();
    await logic.initialize();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
    dismissal.resolve();
    await dismissed;

    expect(logic.state.status).toBeNull();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
    await logic.cleanup();
  });

  it("ignores a late refresh of the dismissed run", async () => {
    const { logic, dismissal, dismiss, respond, onVisibilityChange } =
      createLogic();
    await logic.initialize();
    const pending = dismiss();
    const response = Promise.withResolvers<SelfServeMigrationStatus>();
    respond(response.promise);
    const refresh = logic.refresh();
    dismissal.resolve();
    await pending;
    response.resolve(COMPLETED);
    await refresh;
    expect(logic.state.status).toBeNull();
    expect(onVisibilityChange).toHaveBeenLastCalledWith(false);
    await logic.cleanup();
  });

  it.each(["before", "after"])(
    "keeps a new run when its status arrives %s the old dismissal",
    async (order) => {
      const { logic, dismissal, onVisibilityChange, dismiss, respond } =
        createLogic();
      await logic.initialize();
      const pending = dismiss();
      await logic.cleanup();
      const next = {
        ...COMPLETED,
        runId: "run-2",
        status: "running" as const,
        stage: "migrating",
        completedAt: null,
      };
      const response = Promise.withResolvers<SelfServeMigrationStatus>();
      respond(response.promise);
      const restarted = logic.initialize();
      if (order === "before") {
        response.resolve(next);
        await restarted;
      }
      dismissal.resolve();
      await pending;
      response.resolve(next);
      await restarted;
      expect(logic.state.status).toEqual(next);
      expect(onVisibilityChange).toHaveBeenLastCalledWith(true);
      await logic.cleanup();
    },
  );
});
