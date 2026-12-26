import { describe, expect, it } from "vitest";
import type { MobileAppUpdateState } from "./mobile-app-update-logic";
import { deriveMobileAppUpdateViewState } from "./view-state";

const idle: MobileAppUpdateState = {
  hasManualUpdateAvailable: false,
  hasManualDownloadedUpdate: false,
  fetchUpdateState: "pristine",
  fetchUpdateError: null,
  isReloadingUpdate: false,
  nativeAppUpdate: null,
  openNativeStoreState: "pristine",
  openNativeStoreError: null,
  shouldReloadWhenUpdatePending: false,
};

const updates = {
  isStartupProcedureRunning: false,
  isUpdateAvailable: false,
  isUpdatePending: false,
  isChecking: false,
  isDownloading: false,
};

describe("deriveMobileAppUpdateViewState", () => {
  it("waits for the shell theme before showing a pending update", () => {
    const pending = { ...updates, isUpdatePending: true };
    for (const isPresentationReady of [false, true]) {
      expect(
        deriveMobileAppUpdateViewState(idle, {
          updates: pending,
          isPresentationReady,
        }),
      ).toMatchObject({
        hasDownloadedUpdateReady: true,
        shouldShowUpdateOverlay: isPresentationReady,
        isMobileShellReady: isPresentationReady,
      });
    }
  });

  it("keeps the shell clear during a check and shows the overlay during download", () => {
    const view = (snapshot: typeof updates) =>
      deriveMobileAppUpdateViewState(idle, {
        updates: snapshot,
        isPresentationReady: true,
      });
    expect(view({ ...updates, isChecking: true }).shouldShowUpdateOverlay).toBe(
      false,
    );
    expect(
      view({ ...updates, isDownloading: true }).shouldShowUpdateOverlay,
    ).toBe(true);
  });

  it("keeps the reload button busy while Expo catches up with a manual download", () => {
    expect(
      deriveMobileAppUpdateViewState(
        {
          ...idle,
          hasManualDownloadedUpdate: true,
          shouldReloadWhenUpdatePending: true,
        },
        { updates, isPresentationReady: true },
      ),
    ).toMatchObject({
      hasDownloadedUpdateReady: true,
      shouldShowUpdateOverlay: true,
      isReloadAppButtonLoading: true,
    });
  });
});
