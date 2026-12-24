// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { SelfServeMigrationStatus } from "@app/common/features/user-data-migration/types";
import { MigrationWizardLogic } from "./migration-wizard-logic";

function createLogic(status: SelfServeMigrationStatus["status"]) {
  const navigate = vi.fn();
  const logic = new MigrationWizardLogic({
    services: {
      legacyMigrationAuth: {
        openSession: async () => ({ hasUser: () => false }),
      },
    },
    bgModules: {
      auth: {
        waitForSync: async () => undefined,
        getCurrentAuthUser: async () => ({ id: "user-1" }),
        getCurrentUser: async () => null,
        getSelfServeMigrationStatus: async () => ({
          status: { runId: "run-1", status, dismissedAt: null },
        }),
      },
    },
    initialInputs: { navigate },
  } as never);
  return { logic, navigate };
}

describe("MigrationWizardLogic with an earlier migration", () => {
  it("lets the user start a failed migration again", async () => {
    const { logic, navigate } = createLogic("failed");
    await logic.initialize();

    expect(logic.state.step).toBe("v1-auth");
    expect(navigate).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("opens the app while a migration runs", async () => {
    const { logic, navigate } = createLogic("running");
    await logic.initialize();

    expect(navigate).toHaveBeenCalledWith("/dashboard", { replace: true });
    await logic.cleanup();
  });
});
