import { afterEach, describe, expect, it, vi } from "vitest";
import { createSettingsLogic, savedUser } from "./test-settings-logic";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("SettingsLogic lifecycle", () => {
  it("uses the current signal and inputs after a restart", async () => {
    const { logic, deps, bgModules } = createSettingsLogic();
    await logic.initialize();
    await logic.cleanup();
    await logic.initialize();
    logic.showSavedMessage();
    expect(logic.state.showSavedMessage).toBe(true);

    const nextImageService = {
      convertImage: vi.fn(
        async () => new File(["next"], "next.webp", { type: "image/webp" }),
      ),
      readFileAsBase64: vi.fn(async () => "base64:next"),
    };
    logic.receiveInputs({
      ...deps.initialInputs,
      userProfileImageService: nextImageService,
    } as never);
    await logic.uploadUserAvatarFile(new File(["a"], "a.png"));
    expect(nextImageService.convertImage).toHaveBeenCalled();
    expect(bgModules.userProfile.uploadUserAvatar).toHaveBeenCalledWith({
      bytesBase64: "base64:next",
      mimeType: "image/webp",
    });
  });

  it("clears the saved message timer on cleanup", async () => {
    const { logic } = createSettingsLogic();
    await logic.initialize();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    logic.showSavedMessage();
    expect(vi.getTimerCount()).toBe(1);
    await logic.cleanup();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("finishes a profile save that started before the close", async () => {
    const { logic, bgModules, globalLogic } = createSettingsLogic();
    await logic.initialize();
    const update = Promise.withResolvers<{ user: unknown }>();
    bgModules.userProfile.updateUserProfile.mockReturnValueOnce(
      update.promise as never,
    );
    logic.setEditDisplayName("Saved Name");
    const save = logic.saveUserProfile();
    await vi.waitFor(() =>
      expect(bgModules.userProfile.updateUserProfile).toHaveBeenCalled(),
    );
    await logic.cleanup();
    update.resolve({ user: savedUser() });
    await save;
    expect(globalLogic.setCurrentUser).toHaveBeenCalledWith(savedUser());
    expect(globalLogic.cachePublicUserProfile).toHaveBeenCalled();
  });

  it("finishes an avatar upload, an X unlink and a purchase restore after the close", async () => {
    const { logic, bgModules, globalLogic, uiCapabilities } =
      createSettingsLogic();
    await logic.initialize();
    const upload = Promise.withResolvers<undefined>();
    bgModules.userProfile.uploadUserAvatar.mockReturnValueOnce(upload.promise);
    const unlink = Promise.withResolvers<{ user: unknown }>();
    bgModules.userProfile.unlinkXProfile.mockReturnValueOnce(
      unlink.promise as never,
    );
    const restore = Promise.withResolvers<{
      requestId: string;
      source: string;
      outcome: string;
    }>();
    uiCapabilities.entitlements.requestRestorePurchase.mockReturnValueOnce(
      restore.promise,
    );

    const uploading = logic.uploadUserAvatarFile(new File(["a"], "a.png"));
    const unlinking = logic.unlinkProfileFromX();
    const restoring = logic.restorePurchase();
    await vi.waitFor(() => {
      expect(bgModules.userProfile.uploadUserAvatar).toHaveBeenCalled();
      expect(bgModules.userProfile.unlinkXProfile).toHaveBeenCalled();
      expect(
        uiCapabilities.entitlements.requestRestorePurchase,
      ).toHaveBeenCalled();
    });
    await logic.cleanup();
    upload.resolve(undefined);
    unlink.resolve({ user: savedUser({ twitterHandle: "" }) });
    restore.resolve({
      requestId: "restore-1",
      source: "settings-credits-restore",
      outcome: "restored",
    });
    await Promise.all([uploading, unlinking, restoring]);

    expect(bgModules.imageSupport.invalidateImage).toHaveBeenCalled();
    expect(globalLogic.setCurrentUser).toHaveBeenCalledWith(
      savedUser({ twitterHandle: "" }),
    );
    expect(bgModules.entitlements.restoreIOSPurchase).toHaveBeenCalled();
  });

  it("closes the billing window on close and removes its listener when done", async () => {
    const createPortal = () => ({
      opener: {},
      close: vi.fn(),
      location: { replace: vi.fn() },
    });
    const finished = createPortal();
    const portal = createPortal();
    vi.stubGlobal("window", {
      open: vi.fn().mockReturnValueOnce(finished).mockReturnValueOnce(portal),
    });
    const done = createSettingsLogic();
    await done.logic.initialize();
    await done.logic.openBillingPortal();
    expect(finished.location.replace).toHaveBeenCalled();
    await done.logic.cleanup();
    expect(finished.close).not.toHaveBeenCalled();

    const pending = createSettingsLogic();
    await pending.logic.initialize();
    const request = Promise.withResolvers<{ portalUrl: string }>();
    pending.bgModules.entitlements.createBillingPortal.mockReturnValueOnce(
      request.promise,
    );
    const opening = pending.logic.openBillingPortal();
    await vi.waitFor(() =>
      expect(
        pending.bgModules.entitlements.createBillingPortal,
      ).toHaveBeenCalled(),
    );
    await pending.logic.cleanup();
    expect(portal.close).toHaveBeenCalledTimes(1);
    request.resolve({ portalUrl: "https://billing.example/portal" });
    await opening;
    expect(portal.location.replace).not.toHaveBeenCalled();
  });

  it("reports a failed billing portal only while the page is open", async () => {
    vi.stubGlobal("window", { open: vi.fn(() => null) });
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const portalFailures = () =>
      bgModules.errorHandling.events.emitDetached.mock.calls.filter(
        ([event]) =>
          (event as { options?: { context?: string } }).options?.context ===
          "settings-open-billing-portal",
      );
    bgModules.entitlements.createBillingPortal.mockRejectedValueOnce(
      new Error("portal failed"),
    );
    await logic.openBillingPortal();
    expect(portalFailures()).toHaveLength(1);

    const request = Promise.withResolvers<{ portalUrl: string }>();
    bgModules.entitlements.createBillingPortal.mockReturnValueOnce(
      request.promise,
    );
    const opening = logic.openBillingPortal();
    await vi.waitFor(() =>
      expect(bgModules.entitlements.createBillingPortal).toHaveBeenCalledTimes(
        2,
      ),
    );
    await logic.cleanup();
    request.reject(new Error("portal failed after close"));
    await opening;
    expect(portalFailures()).toHaveLength(1);
  });
});
