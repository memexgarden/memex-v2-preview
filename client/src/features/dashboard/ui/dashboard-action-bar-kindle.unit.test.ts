// @vitest-environment happy-dom
import { Effect } from "effect";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import { toastManager } from "@/features/core/ui/coss/toast";
import type { KindleImportSettings } from "@app/common/features/books/types";
import { setupDashboardActionBarTest } from "./test-dashboard-action-bar";

const syncedSettings: KindleImportSettings = {
  enabled: true,
  syncsPerDay: 4,
  marketplaceDomain: "amazon.co.uk",
  lastSyncAt: "2026-12-20T08:00:00.000Z",
  status: "success",
  errorMessage: null,
};

const signedOutSettings: KindleImportSettings = {
  ...syncedSettings,
  status: "error",
  errorMessage: "Amazon session expired, sign in again",
};

const unreachableSettings: KindleImportSettings = {
  ...syncedSettings,
  status: "error",
  errorMessage: "The Kindle notebook page could not be opened",
};

const REAUTH_MESSAGE =
  "Kindle sync needs you to sign in to Amazon again before we can continue importing highlights.";
const UNREACHABLE_MESSAGE =
  "Kindle sync could not reach the Kindle pages. We will retry on the next schedule, or you can reconnect now.";

function kindleState(logic: { state: Record<string, unknown> }) {
  const {
    kindleImportNeedsAttention,
    kindleImportAttentionMessage,
    kindleImportAttentionKind,
    kindleImportAlertDismissed,
    kindleImportAlertKey,
    isKindleImportConfigured,
    isKindleImportSyncing,
    kindleImportLastSyncAt,
    kindleImportMarketplaceDomain,
    kindleImportSyncsPerDay,
  } = logic.state;
  return {
    kindleImportNeedsAttention,
    kindleImportAttentionMessage,
    kindleImportAttentionKind,
    kindleImportAlertDismissed,
    kindleImportAlertKey,
    isKindleImportConfigured,
    isKindleImportSyncing,
    kindleImportLastSyncAt,
    kindleImportMarketplaceDomain,
    kindleImportSyncsPerDay,
  };
}

describe("DashboardActionBarLogic Kindle import settings", () => {
  it("starts with the attention and status of the user's Kindle settings", async () => {
    const { logic } = await setupDashboardActionBarTest({
      inputs: { userId: "user-1", userKindleImportConfig: signedOutSettings },
    });

    expect(kindleState(logic)).toEqual({
      kindleImportNeedsAttention: true,
      kindleImportAttentionMessage: REAUTH_MESSAGE,
      kindleImportAttentionKind: "reauth",
      kindleImportAlertDismissed: false,
      kindleImportAlertKey: `reauth:${REAUTH_MESSAGE}`,
      isKindleImportConfigured: true,
      isKindleImportSyncing: false,
      kindleImportLastSyncAt: "2026-12-20T08:00:00.000Z",
      kindleImportMarketplaceDomain: "amazon.co.uk",
      kindleImportSyncsPerDay: 4,
    });
  });

  it("shows the message of a sync that left out highlights without a book", async () => {
    const message = "2 Kindle highlights have no matching book";
    const { logic } = await setupDashboardActionBarTest({
      inputs: {
        userId: "user-1",
        userKindleImportConfig: { ...syncedSettings, errorMessage: message },
      },
    });

    expect(kindleState(logic)).toMatchObject({
      kindleImportNeedsAttention: true,
      kindleImportAttentionMessage: message,
      kindleImportAttentionKind: "unmatched",
    });
  });

  it("starts without Kindle settings when no user is given", async () => {
    const { logic } = await setupDashboardActionBarTest({
      inputs: { userKindleImportConfig: signedOutSettings },
    });

    expect(kindleState(logic)).toEqual({
      kindleImportNeedsAttention: false,
      kindleImportAttentionMessage: null,
      kindleImportAttentionKind: null,
      kindleImportAlertDismissed: false,
      kindleImportAlertKey: null,
      isKindleImportConfigured: false,
      isKindleImportSyncing: false,
      kindleImportLastSyncAt: null,
      kindleImportMarketplaceDomain: null,
      kindleImportSyncsPerDay: null,
    });
  });

  it("keeps a dismissed alert for the same problem and shows a new problem again", async () => {
    const { logic, uiCapabilities, globalLogic } =
      await setupDashboardActionBarTest();
    const inputs = { events: globalLogic.events, uiCapabilities };

    logic.receiveInputs({
      ...inputs,
      userKindleImportConfig: signedOutSettings,
    });
    expect(kindleState(logic)).toMatchObject({
      kindleImportAttentionKind: "reauth",
      kindleImportAlertDismissed: false,
    });

    logic.dismissKindleImportAlert();
    logic.receiveInputs({
      ...inputs,
      userKindleImportConfig: { ...signedOutSettings },
    });
    expect(kindleState(logic)).toMatchObject({
      kindleImportAttentionKind: "reauth",
      kindleImportAlertDismissed: true,
    });

    logic.receiveInputs({
      ...inputs,
      userKindleImportConfig: unreachableSettings,
    });
    expect(kindleState(logic)).toEqual({
      kindleImportNeedsAttention: true,
      kindleImportAttentionMessage: UNREACHABLE_MESSAGE,
      kindleImportAttentionKind: "unreachable",
      kindleImportAlertDismissed: false,
      kindleImportAlertKey: `unreachable:${UNREACHABLE_MESSAGE}`,
      isKindleImportConfigured: true,
      isKindleImportSyncing: false,
      kindleImportLastSyncAt: "2026-12-20T08:00:00.000Z",
      kindleImportMarketplaceDomain: "amazon.co.uk",
      kindleImportSyncsPerDay: 4,
    });

    logic.receiveInputs({
      ...inputs,
      userKindleImportConfig: { ...syncedSettings, status: "running" },
    });
    expect(kindleState(logic)).toEqual({
      kindleImportNeedsAttention: false,
      kindleImportAttentionMessage: null,
      kindleImportAttentionKind: null,
      kindleImportAlertDismissed: false,
      kindleImportAlertKey: null,
      isKindleImportConfigured: true,
      isKindleImportSyncing: true,
      kindleImportLastSyncAt: "2026-12-20T08:00:00.000Z",
      kindleImportMarketplaceDomain: "amazon.co.uk",
      kindleImportSyncsPerDay: 4,
    });
  });
});

describe("DashboardActionBarLogic Kindle import status events", () => {
  it("shows the syncing state and the problem of a background status", async () => {
    const { logic, kindleImportEvents } = await setupDashboardActionBarTest();

    await kindleImportEvents.emit({
      type: "statusChanged",
      state: {
        settings: syncedSettings,
        isSyncing: true,
        lastError: null,
        needsReauth: false,
      },
    });
    expect(kindleState(logic)).toMatchObject({
      isKindleImportSyncing: true,
      kindleImportNeedsAttention: false,
    });

    await kindleImportEvents.emit({
      type: "statusChanged",
      state: {
        settings: null,
        isSyncing: false,
        lastError: "Request failed",
        needsReauth: true,
      },
    });
    expect(kindleState(logic)).toEqual({
      kindleImportNeedsAttention: true,
      kindleImportAttentionMessage: REAUTH_MESSAGE,
      kindleImportAttentionKind: "reauth",
      kindleImportAlertDismissed: false,
      kindleImportAlertKey: `reauth:${REAUTH_MESSAGE}`,
      isKindleImportConfigured: false,
      isKindleImportSyncing: false,
      kindleImportLastSyncAt: null,
      kindleImportMarketplaceDomain: null,
      kindleImportSyncsPerDay: null,
    });
  });
});

describe("DashboardActionBarLogic Kindle import actions", () => {
  it("syncs Kindle once at a time with the marketplace of the settings", async () => {
    const { logic, uiCapabilities, globalLogic } =
      await setupDashboardActionBarTest();
    logic.receiveInputs({
      events: globalLogic.events,
      uiCapabilities,
      userKindleImportConfig: syncedSettings,
    });
    const syncs: { marketplaceDomain?: string }[] = [];
    const finishSync = Promise.withResolvers<void>();
    uiCapabilities.kindleImport.forceSync = async (params) => {
      syncs.push({ marketplaceDomain: params.marketplaceDomain });
      await finishSync.promise;
    };

    logic.manualSyncKindleImport();
    logic.manualSyncKindleImport();
    expect(logic.state.isKindleImportSyncing).toBe(true);
    expect(logic.state.requestKindleImportSyncState).toBe("running");
    finishSync.resolve();
    await expect
      .poll(() => logic.state.requestKindleImportSyncState)
      .toBe("success");

    expect(syncs).toEqual([{ marketplaceDomain: "amazon.co.uk" }]);
    expect(logic.state.isKindleImportSyncing).toBe(true);
  });

  it("does not ask for a sync while the Kindle settings show a running sync", async () => {
    const { logic, uiCapabilities } = await setupDashboardActionBarTest({
      inputs: {
        userId: "user-1",
        userKindleImportConfig: { ...syncedSettings, status: "running" },
      },
    });
    let syncs = 0;
    uiCapabilities.kindleImport.forceSync = async () => {
      syncs += 1;
    };

    logic.manualSyncKindleImport();

    expect(syncs).toBe(0);
    expect(logic.state.requestKindleImportSyncState).toBe("pristine");
  });

  it("logs a failed Kindle sync and ends the syncing state", async () => {
    const { logic, uiCapabilities, logger } =
      await setupDashboardActionBarTest();
    uiCapabilities.kindleImport.forceSync = async () => {
      throw new Error("The Kindle tab could not be opened");
    };

    logic.manualSyncKindleImport();
    await expect
      .poll(() => logic.state.requestKindleImportSyncState)
      .toBe("error");

    expect(logic.state.isKindleImportSyncing).toBe(false);
    expect(logic.state.requestKindleImportSyncError).toBe(
      "The Kindle tab could not be opened",
    );
    expect(logger.entries).toContainEqual(
      expect.objectContaining({ message: "Failed to sync Kindle import" }),
    );
  });

  it("ends the syncing state when the sync fails after the action bar reopened", async () => {
    const { logic, uiCapabilities } = await setupDashboardActionBarTest();
    const sync = Promise.withResolvers<string | undefined>();
    uiCapabilities.kindleImport.forceSync = () => sync.promise;
    logic.manualSyncKindleImport();
    expect(logic.state.isKindleImportSyncing).toBe(true);

    await logic.cleanup();
    await logic.initialize();
    sync.reject(new Error("Extension did not answer"));

    await expect.poll(() => logic.state.isKindleImportSyncing).toBe(false);
  });

  it("opens the extension install overlay instead of the Kindle login without the extension", async () => {
    const { logic, uiCapabilities } = await setupDashboardActionBarTest({
      inputs: { hasInstalledExtension: false },
    });
    const logins: unknown[] = [];
    uiCapabilities.kindleImport.startLoginFlow = async (params) => {
      logins.push(params);
    };
    logic.toggleDownloadMenu();

    await logic.startKindleImportLogin();

    expect(logins).toEqual([]);
    expect(logic.state).toMatchObject({
      isDownloadMenuOpen: false,
      isKindleInstallOverlayOpen: true,
      kindleImportStartState: "pristine",
    });
  });

  it("starts the Kindle login with the default syncs per day", async () => {
    const { logic, uiCapabilities } = await setupDashboardActionBarTest({
      inputs: { hasInstalledExtension: true },
    });
    const logins: { marketplaceDomain?: string; syncsPerDay?: number }[] = [];
    uiCapabilities.kindleImport.startLoginFlow = async (params) => {
      logins.push({
        marketplaceDomain: params.marketplaceDomain,
        syncsPerDay: params.syncsPerDay,
      });
    };

    await logic.startKindleImportLogin();

    expect(logins).toEqual([
      {
        marketplaceDomain: undefined,
        syncsPerDay: uiCapabilities.kindleImport.defaultSyncsPerDay,
      },
    ]);
    expect(logic.state).toMatchObject({
      kindleImportStartState: "success",
      kindleImportStartError: null,
      isKindleImportStartingOverlayOpen: false,
    });
  });

  it.each([
    ["in the extension", true],
    ["on the website", false],
  ])(
    "shows a Kindle login that fails %s and reports it once",
    async (_place, isExtension) => {
      const failure = new Error("Amazon sign-in page did not load");
      const { logic, uiCapabilities, logger, capturedErrors } =
        await setupDashboardActionBarTest({
          inputs: { hasInstalledExtension: true },
          remote: {
            kindleImport: {
              startLoginFlow: async () => {
                throw failure;
              },
            },
          },
        });
      const { startLoginFlow } = uiCapabilities.kindleImport;
      uiCapabilities.kindleImport.startLoginFlow = (params) =>
        startLoginFlow({
          ...params,
          bridgeService: {
            ...params.bridgeService,
            canUseDirectExtensionRuntime: () => isExtension,
            sendStartLoginCommand: () => Effect.fail(failure),
          },
        });

      await logic.startKindleImportLogin();

      expect(logic.state).toMatchObject({
        kindleImportStartState: "error",
        kindleImportStartError: failure.message,
        isKindleImportStartingOverlayOpen: true,
        isKindleInstallOverlayOpen: false,
      });
      expect(logger.entries).toContainEqual(
        expect.objectContaining({
          message: "Failed to start Kindle login flow",
        }),
      );
      expect(capturedErrors).toMatchObject([
        { options: { context: "kindle-import:start-login" } },
      ]);
    },
  );
});

describe("DashboardActionBarLogic help chat", () => {
  it("reports a help chat that does not open and keeps the error", async () => {
    const { logic, uiCapabilities, capturedErrors } =
      await setupDashboardActionBarTest();
    uiCapabilities.supportChat.toggleSupportChat = async () => {
      throw new Error("Support chat script did not load");
    };

    await logic.toggleHelpChat({
      anchor: document.body,
      fallbackToHelpDesk: false,
    });

    expect(logic.state).toMatchObject({
      helpChatState: "error",
      helpChatError: "Support chat script did not load",
    });
    await expect
      .poll(() => capturedErrors)
      .toEqual([
        expect.objectContaining({
          type: "captureError",
          options: {
            context: "Failed to open help chat",
            errorClass: "yellow",
          },
        }),
      ]);
  });

  it("shows a toast for a failed help chat only while the action bar is open", async () => {
    const { logic, uiCapabilities, capturedErrors } =
      await setupDashboardActionBarTest();
    const addToast = vi.spyOn(toastManager, "add");
    onTestFinished(() => addToast.mockRestore());
    uiCapabilities.supportChat.toggleSupportChat = async () => {
      throw new Error("Support chat script did not load");
    };
    await logic.toggleHelpChat({
      anchor: document.body,
      fallbackToHelpDesk: false,
    });
    expect(addToast.mock.calls).toEqual([
      [{ type: "error", title: "Could not open support chat" }],
    ]);

    const failChat = Promise.withResolvers<void>();
    uiCapabilities.supportChat.toggleSupportChat = async () => {
      await failChat.promise;
    };
    const closedRequest = logic.toggleHelpChat({
      anchor: document.body,
      fallbackToHelpDesk: false,
    });
    await logic.cleanup();
    failChat.reject(new Error("Support chat closed with the page"));
    await closedRequest;

    expect(addToast).toHaveBeenCalledTimes(1);
    await expect.poll(() => capturedErrors.length).toBe(2);
  });

  it("opens the help chat with the given anchor and help desk choice", async () => {
    const { logic, uiCapabilities, capturedErrors } =
      await setupDashboardActionBarTest();
    const calls: { anchor?: Element | null; fallbackToHelpDesk?: boolean }[] =
      [];
    uiCapabilities.supportChat.toggleSupportChat = async (params) => {
      calls.push({
        anchor: params?.anchor,
        fallbackToHelpDesk: params?.fallbackToHelpDesk,
      });
    };

    await logic.toggleHelpChat({
      anchor: document.body,
      fallbackToHelpDesk: true,
    });

    expect(calls).toEqual([
      { anchor: document.body, fallbackToHelpDesk: true },
    ]);
    expect(logic.state.helpChatState).toBe("success");
    expect(capturedErrors).toEqual([]);
  });
});
