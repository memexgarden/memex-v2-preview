import { describe, expect, it, onTestFinished, vi } from "vitest";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { ProfileCardLogic } from "./profile-card-logic";

async function openCard() {
  const app = await setupSharedReadApp();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<never>();
  app.cloud.setMockResponse("get-user-profiles-by-ids", () => {
    started.resolve();
    return response.promise;
  });
  const logic = new ProfileCardLogic({
    globalLogic: app.globalLogic,
    errorHandling: app.bgModules.errorHandling,
    initialInputs: { userId: app.second.user.id, cachedProfile: null },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  logic.scheduleOpen();
  await started.promise;
  expect(logic.state.loadState).toBe("running");
  const reports = () =>
    app.capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "profile-card:load-profile",
    );
  return { logic, response, reports };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("ProfileCardLogic failed profile load", () => {
  it("shows and reports the failure while the card is mounted", async () => {
    const { logic, response, reports } = await openCard();
    response.reject(new Error("profile failed"));
    await vi.waitFor(() => expect(logic.state.loadState).toBe("error"));
    expect(logic.state.loadError).toContain("profile failed");
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
  });

  it("reports nothing after the card unmounts", async () => {
    const { logic, response, reports } = await openCard();
    await logic.cleanup();
    response.reject(new Error("profile failed"));
    await settled();
    expect(reports()).toEqual([]);
  });
});
