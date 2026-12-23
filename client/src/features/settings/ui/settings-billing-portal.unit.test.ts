import { describe, expect, it, onTestFinished, vi } from "vitest";
import { createAppUICapabilities } from "@/features/core/live/ui/app-ui-capabilities";
import { setupSharedReadApp } from "@/features/global-ui-state/ui/test-fixtures/shared-read-app";
import { SettingsLogic } from "./logic";

async function openPortal() {
  const app = await setupSharedReadApp();
  const started = Promise.withResolvers<void>();
  const response = Promise.withResolvers<{ portalUrl: string }>();
  app.cloud.setMockResponse("create-billing-portal", () => {
    started.resolve();
    return response.promise;
  });
  const portal = {
    opener: {},
    close: vi.fn(),
    location: { replace: vi.fn() },
  };
  vi.spyOn(window, "open").mockReturnValue(portal as unknown as Window);
  const logic = new SettingsLogic({
    services: app.uiServices,
    storage: app.storage,
    bgModules: app.bgModules,
    globalLogic: app.globalLogic,
    initialInputs: {
      events: app.globalLogic.events,
      uiCapabilities: createAppUICapabilities(),
      userProfileImageService: app.uiServices.userProfileImage,
    },
  });
  await logic.initialize();
  onTestFinished(() => logic.cleanup());
  const opening = logic.openBillingPortal();
  await started.promise;
  const reports = () =>
    app.capturedErrors.filter(
      (event) =>
        event.type === "captureError" &&
        event.options?.context === "settings-open-billing-portal",
    );
  return { logic, portal, response, opening, reports };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("SettingsLogic billing portal", () => {
  it("shows and reports a failure while the page is open", async () => {
    const { logic, portal, response, opening, reports } = await openPortal();
    response.reject(new Error("portal failed"));
    await opening;
    expect(portal.close).toHaveBeenCalledTimes(1);
    expect(logic.state.billingPortalError).toContain("portal failed");
    await vi.waitFor(() => expect(reports()).toHaveLength(1));
  });

  it("opens one portal for two clicks during the request", async () => {
    const { logic, portal, response, opening } = await openPortal();
    await logic.openBillingPortal();
    response.resolve({ portalUrl: "https://billing.example/portal" });
    await opening;
    expect(window.open).toHaveBeenCalledTimes(1);
    expect(portal.location.replace).toHaveBeenCalledTimes(1);
    expect(portal.close).not.toHaveBeenCalled();
  });

  it("closes the window and reports nothing after the page closes", async () => {
    const { logic, portal, response, opening, reports } = await openPortal();
    await logic.cleanup();
    response.reject(new Error("portal failed"));
    await opening;
    await settled();
    expect(portal.close).toHaveBeenCalled();
    expect(reports()).toEqual([]);
  });
});
