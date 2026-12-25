// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { InstanceStorageSettings } from "@app/common/features/self-hosting/utils/storage-settings";
import { AdminUpdateService } from "../services/admin-update-service";
import { BackendProfilesPageLogic } from "./backend-profiles-page-logic";
import { FeatureSettingsGlobalPlugin } from "./feature-settings-global-plugin";
import { SelfHostingAdminLogic } from "./self-hosting-admin-logic";
import { ServerUpdateNoticeLogic } from "./server-update-notice-logic";
import { StorageCardLogic } from "./storage-card-logic";

const ORIGIN_A = "https://alpha.memex.example";
const ORIGIN_B = "https://beta.memex.example";
const POLL_MS = 3_000;
const RUNNING = { status: "running", fromVersion: "1.0.0" };
const auth = { refreshIdToken: async () => ({ accessToken: "token-1" }) };

const runtime = (publicOrigin: string) => ({
  instanceId: publicOrigin,
  publicOrigin,
});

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
      profiles: [] as unknown[],
      readStatus: vi.fn(async (): Promise<unknown> => ({
        ok: true,
        serverUpdate: { required: true, isAdmin: true, update: RUNNING },
      })),
      requestUpdate: vi.fn(async (): Promise<unknown> => ({ ok: true })),
      changeServers: vi.fn(async (): Promise<unknown> => ({ ok: true })),
    };
    const permissions = {
      contains: vi.fn(async () => false),
      request: vi.fn(async () => true),
      remove: vi.fn(async () => true),
    };
    vi.stubGlobal("chrome", {
      permissions,
      runtime: {
        sendMessage: ({ action }: { action: string }) => {
          if (action === "server-update-status") return page.readStatus();
          if (action === "request-server-update") return page.requestUpdate();
          if (action !== "list") return page.changeServers();
          return Promise.resolve({
            ok: true,
            store: {
              activeProfileId: page.activeProfileId,
              profiles: page.profiles,
            },
          });
        },
      },
    });
    const logic = new BackendProfilesPageLogic({
      bgModules: {
        errorHandling: { events: { emitDetached: captureError } },
      },
    } as never);
    return { logic, page, permissions, captureError };
  }

  it("follows the server update again after a profile action fails", async () => {
    const { logic, page } = setup();
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    page.changeServers.mockRejectedValue(new Error("Switch failed"));
    await logic.runCommand("switch:p2", { action: "switch", profileId: "p2" });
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

    const switched = Promise.withResolvers<unknown>();
    page.changeServers.mockReturnValue(switched.promise);
    const running = logic.runCommand("switch:p2", {
      action: "switch",
      profileId: "p2",
    });
    await vi.advanceTimersByTimeAsync(POLL_MS * 3);
    expect(page.readStatus).not.toHaveBeenCalled();

    switched.resolve({ ok: true });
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
    await logic.runCommand("switch:p2", { action: "switch", profileId: "p2" });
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

  it("reports a removal that gets no answer after the page closes one time", async () => {
    const { logic, page, captureError } = setup();
    const removal = Promise.withResolvers<unknown>();
    page.changeServers.mockReturnValue(removal.promise);
    await logic.initialize();
    const removing = logic.runCommand("remove:p2", {
      action: "remove",
      profileId: "p2",
    });
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    removal.reject(new Error("Removal failed"));
    await removing;

    expect(captureError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ error: new Error("Removal failed") }),
    );
  });

  it("names a server that another tab removed and reads the list again", async () => {
    const { logic, page, captureError } = setup();
    page.profiles = [{ id: "p2", discovery: { publicOrigin: ORIGIN_B } }];
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    page.profiles = [];
    page.changeServers.mockResolvedValue({
      ok: false,
      error: "The Memex server is no longer in the list.",
    });
    await logic.runCommand("remove:p2", { action: "remove", profileId: "p2" });

    expect(logic.state).toMatchObject({
      error: "beta.memex.example is no longer in the list of Memex servers.",
      store: { profiles: [] },
    });
    // The background reports its own refusal.
    expect(captureError).not.toHaveBeenCalled();
    await logic.cleanup();
  });

  it("takes back a new access when the server is refused after the page closes", async () => {
    const { logic, page, permissions, captureError } = setup();
    const answer = Promise.withResolvers<unknown>();
    page.changeServers.mockReturnValue(answer.promise);
    await logic.initialize();
    logic.setOrigin("beta.memex.example");
    const adding = logic.addServer();
    await vi.advanceTimersByTimeAsync(0);
    await logic.cleanup();
    answer.resolve({ ok: false, error: "Not a Memex server" });
    await adding;

    expect(permissions.remove).toHaveBeenCalledExactlyOnceWith({
      origins: [`${ORIGIN_B}/*`],
    });
    // The background reports its own refusal.
    expect(captureError).not.toHaveBeenCalled();
  });

  it("shows why a server was refused when the browser keeps the access", async () => {
    const { logic, page, permissions } = setup();
    page.changeServers.mockResolvedValue({
      ok: false,
      error: "Not a Memex server",
    });
    permissions.remove.mockRejectedValue(
      new Error("You cannot remove required permissions."),
    );
    await logic.initialize();
    logic.setOrigin("beta.memex.example");
    await logic.addServer();

    expect(logic.state).toMatchObject({
      error: "Not a Memex server",
      origin: "beta.memex.example",
    });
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
    const fetchMock = vi.fn(async (url: string) => {
      const { hostname, pathname } = new URL(url);
      if (pathname.endsWith("/status")) {
        return Response.json({ capabilities: {}, operations: null });
      }
      if (pathname.endsWith("/backups")) {
        return Response.json({
          settings: { mode: "folder", folder: `/${hostname}` },
          backups: [`backup-of-${hostname}`],
        });
      }
      return Response.json({ state: {}, release: { version: "1.1.0" } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const errorHandling = { events: { emitDetached: vi.fn() } };
    const features = new FeatureSettingsGlobalPlugin({
      services: {
        adminUpdate: new AdminUpdateService(),
        auth: { getCurrentSession: auth.refreshIdToken },
      },
      api: { background: { errorHandling } },
    } as never);
    await features.initialize();
    const logic = new SelfHostingAdminLogic({
      errorHandling,
      features: features.reader,
      initialInputs: { auth: sharedAuth, runtime: runtime(ORIGIN_A) },
    } as never);
    await logic.initialize();
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.status).not.toBeNull();
    expect(logic.state.backups).toEqual(["backup-of-alpha.memex.example"]);

    refreshIdToken = () => token.promise;
    const updating = logic.requestUpdate();
    expect(logic.state.activeAction).toBe("update");
    logic.receiveInputs({
      auth: sharedAuth,
      runtime: runtime(ORIGIN_B),
    } as never);
    expect(logic.state).toMatchObject({
      status: null,
      activeAction: null,
      backups: [],
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(logic.state.backups).toEqual(["backup-of-beta.memex.example"]);

    token.resolve({ accessToken: "token-1" });
    await updating;
    const posts = fetchMock.mock.calls
      .map(([url]) => url)
      .filter((url) => url.endsWith("/updates/request"));
    expect(posts).toEqual([`${ORIGIN_A}/api/admin/updates/request`]);
    expect(logic.state.notice).toBeNull();
    await logic.cleanup();
    await features.cleanup();
  });
});
