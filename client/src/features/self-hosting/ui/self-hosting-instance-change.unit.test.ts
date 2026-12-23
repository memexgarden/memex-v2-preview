// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstanceStorageSettings } from "@app/common/features/self-hosting/utils/storage-settings";
import { BackendProfilesPageLogic } from "./backend-profiles-page-logic";
import { SelfHostingAdminLogic } from "./self-hosting-admin-logic";
import { ServerUpdateNoticeLogic } from "./server-update-notice-logic";
import { StorageCardLogic } from "./storage-card-logic";
import { SelfHostingUpdateOverlayLogic } from "./update-overlay/self-hosting-update-overlay-logic";

const ORIGIN_A = "https://alpha.memex.example";
const ORIGIN_B = "https://beta.memex.example";
const POLL_MS = 3_000;
const RUNNING = { status: "running", fromVersion: "1.0.0" };
const auth = { refreshIdToken: async () => ({ accessToken: "token-1" }) };

const runtime = (publicOrigin: string) => ({
  instanceId: publicOrigin,
  publicOrigin,
});

function prompt(version: string) {
  return {
    state: { updateAvailable: true, installedVersion: "1.0.0" },
    release: { version },
    preferences: { autoUpdates: false, dismissedVersion: null },
    dismissed: false,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("BackendProfilesPageLogic", () => {
  function setup() {
    const captureError = vi.fn();
    const page = {
      activeProfileId: "p1",
      readStatus: vi.fn(async (): Promise<unknown> => ({
        ok: true,
        serverUpdate: { required: true, isAdmin: true, update: RUNNING },
      })),
      requestUpdate: vi.fn(async (): Promise<unknown> => ({ ok: true })),
    };
    vi.stubGlobal("chrome", {
      runtime: {
        sendMessage: ({ action }: { action: string }) => {
          if (action === "server-update-status") return page.readStatus();
          if (action === "request-server-update") return page.requestUpdate();
          return Promise.resolve({
            ok: true,
            store: { activeProfileId: page.activeProfileId, profiles: [] },
          });
        },
      },
    });
    const logic = new BackendProfilesPageLogic({
      bgModules: {
        errorHandling: { events: { emitDetached: captureError } },
      },
    } as never);
    return { logic, page, captureError };
  }

  it("follows the server update again after a profile action fails", async () => {
    const { logic, page } = setup();
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    await logic.runProfileAction("switch:p2", async () => {
      throw new Error("Switch failed");
    });
    expect(logic.state.error).toBe("Switch failed");

    page.readStatus.mockClear();
    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(page.readStatus).toHaveBeenCalledTimes(2);
    await logic.cleanup();
  });

  it("does not read the status of the previous profile during a switch", async () => {
    const { logic, page } = setup();
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    page.readStatus.mockClear();

    const switched = Promise.withResolvers<void>();
    const running = logic.runProfileAction("switch:p2", () => switched.promise);
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(page.readStatus).not.toHaveBeenCalled();

    switched.resolve();
    await running;
    expect(page.readStatus).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("does not show an accepted update on the profile that replaced its own", async () => {
    const { logic, page } = setup();
    const idle = { required: false, isAdmin: true, update: null };
    page.readStatus.mockResolvedValue({ ok: true, serverUpdate: idle });
    const request = Promise.withResolvers<unknown>();
    page.requestUpdate.mockReturnValue(request.promise);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);

    const updating = logic.updateServer();
    page.activeProfileId = "p2";
    await logic.runProfileAction("switch:p2", async () => undefined);
    await vi.advanceTimersByTimeAsync(0);
    const shown: unknown[] = [];
    logic.subscribe(() => shown.push(logic.state.serverUpdate?.update));
    request.resolve({ ok: true, update: RUNNING });
    await updating;

    expect(shown).not.toContain(RUNNING);
    await logic.cleanup();
  });

  it("ends the loading state when an update request replaces the first read", async () => {
    const { logic, page } = setup();
    page.readStatus.mockReturnValueOnce(new Promise(() => undefined));
    await logic.initialize();
    expect(logic.state.serverUpdateLoadState).toBe("running");

    await logic.updateServer();
    expect(logic.state.serverUpdateLoadState).not.toBe("running");
    expect(logic.state.serverUpdate?.update).toEqual(RUNNING);
    await logic.cleanup();
  });

  it("reports one error when the status read after an update request fails", async () => {
    const { logic, page, captureError } = setup();
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    page.readStatus.mockRejectedValue(new Error("Status failed"));

    await logic.updateServer();
    expect(logic.state.updateServerError).toBe("Status failed");
    expect(logic.state.serverUpdateLoadError).toBeNull();
    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("reports an update request that fails after the page closes", async () => {
    const { logic, page, captureError } = setup();
    const request = Promise.withResolvers<unknown>();
    page.requestUpdate.mockReturnValue(request.promise);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    const updating = logic.updateServer();
    await logic.cleanup();
    request.reject(new Error("Update failed"));
    await updating;

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error: new Error("Update failed") }),
    );
  });
});

describe("ServerUpdateNoticeLogic", () => {
  it("reports settings that fail to open after the notice closes", async () => {
    const opened = Promise.withResolvers<unknown>();
    const captureError = vi.fn();
    vi.stubGlobal("chrome", {
      runtime: {
        id: "extension",
        sendMessage: ({ action }: { action: string }) =>
          action === "status" ? Promise.resolve({ ok: true }) : opened.promise,
      },
    });
    const logic = new ServerUpdateNoticeLogic({
      bgModules: { errorHandling: { events: { emitDetached: captureError } } },
    } as never);
    await logic.initialize();
    const opening = logic.openSettings();
    await logic.cleanup();
    opened.reject(new Error("No tab"));
    await opening;
    expect(captureError).toHaveBeenCalledTimes(1);
  });
});

describe("SelfHostingUpdateOverlayLogic", () => {
  function setup() {
    const checkB = Promise.withResolvers<unknown>();
    const saveChoice = Promise.withResolvers<void>();
    const requestUpdate = vi.fn(async () => undefined);
    const logic = new SelfHostingUpdateOverlayLogic({
      logger: { error: vi.fn() },
      adminUpdate: {
        check: ({ publicOrigin }: { publicOrigin: string }) =>
          publicOrigin === ORIGIN_A
            ? Promise.resolve(prompt("1.1.0"))
            : checkB.promise,
        saveChoice: () => saveChoice.promise,
        requestUpdate,
      },
      initialInputs: { auth, runtime: runtime(ORIGIN_A) },
    } as never);
    const switchToB = () =>
      logic.receiveInputs({ auth, runtime: runtime(ORIGIN_B) } as never);
    return { logic, checkB, saveChoice, requestUpdate, switchToB };
  }

  it("hides the update of the previous instance at once", async () => {
    const { logic, switchToB } = setup();
    await logic.initialize();
    expect(logic.state.visible).toBe(true);
    switchToB();
    expect(logic.state.visible).toBe(false);
    expect(logic.state.release).toBeNull();
    await logic.cleanup();
  });

  it("keeps the new prompt open when the update of the previous instance ends", async () => {
    const { logic, checkB, saveChoice, requestUpdate, switchToB } = setup();
    await logic.initialize();
    const updating = logic.updateNow();
    switchToB();
    checkB.resolve(prompt("2.1.0"));
    await vi.advanceTimersByTimeAsync(0);
    saveChoice.resolve();
    await updating;

    expect(requestUpdate).toHaveBeenCalledExactlyOnceWith({
      publicOrigin: ORIGIN_A,
      accessToken: "token-1",
    });
    expect(logic.state).toMatchObject({
      visible: true,
      release: { version: "2.1.0" },
    });
    await logic.cleanup();
  });
});

describe("StorageCardLogic", () => {
  it("does not offer the settings of the previous instance for a save", async () => {
    const settings: InstanceStorageSettings = {
      mode: "local",
      endpoint: "",
      bucket: "alpha",
      region: "",
      editable: true,
      restartRequired: false,
    };
    const saveStorage = vi.fn();
    const logic = new StorageCardLogic({
      adminUpdate: {
        getStorage: ({ publicOrigin }: { publicOrigin: string }) =>
          publicOrigin === ORIGIN_A
            ? Promise.resolve(settings)
            : new Promise(() => undefined),
        saveStorage,
      },
      errorHandling: { events: { emitDetached: vi.fn() } },
      initialInputs: { auth, publicOrigin: ORIGIN_A },
    } as never);
    await logic.initialize();
    logic.receiveInputs({ auth, publicOrigin: ORIGIN_B } as never);
    expect(logic.state.settings).toBeNull();
    await logic.save();
    expect(saveStorage).not.toHaveBeenCalled();
    await logic.cleanup();
  });
});

describe("SelfHostingAdminLogic", () => {
  it("sends an accepted update to its own instance and frees the new one", async () => {
    const token = Promise.withResolvers<{ accessToken: string }>();
    let refreshIdToken = auth.refreshIdToken;
    const sharedAuth = { refreshIdToken: () => refreshIdToken() };
    const fetchMock = vi.fn(async (url: string) =>
      Response.json(
        url.endsWith("/status")
          ? { capabilities: {}, operations: null }
          : { state: {}, release: { version: "1.1.0" } },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const logic = new SelfHostingAdminLogic({
      errorHandling: { events: { emitDetached: vi.fn() } },
      features: {
        state: { backupsByOrigin: {}, backupsLoadErrorByOrigin: {} },
        subscribe: () => () => undefined,
        holdBackups: () => () => undefined,
        ensureBackups: async () => undefined,
        refreshBackups: async () => undefined,
      },
      initialInputs: { auth: sharedAuth, runtime: runtime(ORIGIN_A) },
    } as never);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.status).not.toBeNull();

    refreshIdToken = () => token.promise;
    const updating = logic.requestUpdate();
    expect(logic.state.activeAction).toBe("update");
    logic.receiveInputs({
      auth: sharedAuth,
      runtime: runtime(ORIGIN_B),
    } as never);
    expect(logic.state).toMatchObject({ status: null, activeAction: null });

    token.resolve({ accessToken: "token-1" });
    await updating;
    const posts = fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.endsWith("/updates/request"));
    expect(posts).toEqual([`${ORIGIN_A}/api/admin/updates/request`]);
    expect(logic.state.notice).toBeNull();
    await logic.cleanup();
  });
});
