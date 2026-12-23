import { afterEach, describe, expect, it, vi } from "vitest";
import { SETTINGS_CONFIG } from "@app/common/features/users/types";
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

  it("finishes the queued setting saves after the close and reports the failed one once", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    const write = Promise.withResolvers<never>();
    const saveSettings = bgModules.settings.updateSettingsForSettingsRoute;
    saveSettings.mockReturnValueOnce(write.promise);
    const failed = logic.setSettingEnabled(SETTINGS_CONFIG.shortcuts.id, false);
    const queued = logic.setSidebarTriggerPosition("top");
    expect(saveSettings).toHaveBeenCalledTimes(1);

    await logic.cleanup();
    const failure = new Error("offline");
    write.reject(failure);
    await Promise.all([failed, queued]);

    expect(bgModules.errorHandling.events.emitDetached.mock.calls).toEqual([
      [
        {
          type: "captureError",
          error: failure,
          options: { context: "settings-update-failed", errorClass: "yellow" },
        },
      ],
    ]);
    expect(saveSettings).toHaveBeenCalledTimes(2);
    expect(
      saveSettings.mock.calls[1][0].inpageUi.find(
        (item) => item.id === "sidebarTrigger",
      )?.localConfig,
    ).toMatchObject({ position: "top" });
  });

  it("restores and reports a setting when the save throws at once", async () => {
    const { logic, bgModules } = createSettingsLogic();
    await logic.initialize();
    bgModules.settings.updateSettingsForSettingsRoute.mockImplementationOnce(
      () => {
        throw new Error("The background is gone");
      },
    );
    await logic.setSettingEnabled(SETTINGS_CONFIG.shortcuts.id, false);

    expect(logic.state.settingsForSettingsRoute?.shortcuts.config.enabled).toBe(
      true,
    );
    expect(logic.state.settingsMutationError).toBe("The background is gone");
    expect(bgModules.errorHandling.events.emitDetached).toHaveBeenCalledTimes(
      1,
    );
  });

  it("asks for no admin status when the page closes during the token read", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { logic, bgModules } = createSettingsLogic({
      inputs: {
        instanceAdminContext: {
          publicOrigin: "https://memex.example",
          userId: "u1",
        },
      } as never,
    });
    const token = Promise.withResolvers<{ accessToken: string }>();
    bgModules.auth.refreshIdToken.mockReturnValueOnce(token.promise);
    const start = logic.initialize().catch(() => undefined);
    await vi.waitFor(() =>
      expect(bgModules.auth.refreshIdToken).toHaveBeenCalled(),
    );
    const closed = logic.cleanup();
    token.resolve({ accessToken: "access-token" });
    await Promise.all([start, closed]);

    expect(fetch).not.toHaveBeenCalled();
    expect(bgModules.errorHandling.events.emitDetached).not.toHaveBeenCalled();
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
});
