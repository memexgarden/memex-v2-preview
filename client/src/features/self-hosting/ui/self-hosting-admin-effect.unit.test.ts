// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstanceStorageSettings } from "@app/common/features/self-hosting/utils/storage-settings";
import type { MemexPerformanceStatusResponse } from "@app/common/features/self-hosting/utils/performance";
import { MEMEX_RUNTIME_CONFIG_GLOBAL } from "@app/common/features/self-hosting/types";
import { StorageCardLogic } from "./storage-card-logic";
import { PerformanceCardLogic } from "./performance-card-logic";
import { SelfHostingUpdateOverlayLogic } from "./update-overlay/self-hosting-update-overlay-logic";
import { BackendProfilesPageLogic } from "./backend-profiles-page-logic";

const ORIGIN_A = "https://alpha.memex.example";
const ORIGIN_B = "https://beta.memex.example";

const STORAGE_A: InstanceStorageSettings = {
  mode: "local",
  endpoint: "",
  bucket: "alpha-bucket",
  region: "",
  editable: true,
  restartRequired: false,
};

const STORAGE_B: InstanceStorageSettings = {
  mode: "s3",
  endpoint: "https://s3.beta.example",
  bucket: "beta-bucket",
  region: "eu-central-1",
  editable: true,
  restartRequired: false,
};

const RUNTIME_A = { instanceId: "instance-a", publicOrigin: ORIGIN_A };
const RUNTIME_B = { instanceId: "instance-b", publicOrigin: ORIGIN_B };

const PROMPT_A = {
  state: { installedVersion: "1.0.0", updateAvailable: true },
  release: { version: "1.1.0" },
  preferences: { autoUpdates: false },
  dismissed: false,
};

const PROMPT_B = {
  ...PROMPT_A,
  state: { ...PROMPT_A.state, installedVersion: "2.0.0" },
  release: { version: "2.1.0" },
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (globalThis as Record<string, unknown>)[MEMEX_RUNTIME_CONFIG_GLOBAL];
});

describe("StorageCardLogic Effect cancellation and stale status suppression", () => {
  it("cancels the previous instance read on profile change and ignores late results", async () => {
    const readA = Promise.withResolvers<InstanceStorageSettings>();
    let signalA: AbortSignal | undefined;
    const getStorage = vi.fn(
      ({
        publicOrigin,
        signal,
      }: {
        publicOrigin: string;
        signal: AbortSignal;
      }) => {
        if (publicOrigin === ORIGIN_A) {
          signalA = signal;
          return readA.promise;
        }
        return Promise.resolve(STORAGE_B);
      },
    );
    const auth = { refreshIdToken: async () => ({ accessToken: "token-1" }) };
    const logic = new StorageCardLogic({
      adminUpdate: { getStorage, saveStorage: vi.fn() },
      errorHandling: { events: { emitDetached: vi.fn() } },
      initialInputs: { auth, publicOrigin: ORIGIN_A },
    } as never);

    const init = logic.initialize();
    await vi.waitFor(() => {
      expect(signalA).toBeDefined();
    });

    logic.receiveInputs({ auth, publicOrigin: ORIGIN_B } as never);
    await vi.waitFor(() => {
      expect(logic.state.settings).toEqual(STORAGE_B);
    });
    expect(signalA?.aborted).toBe(true);

    readA.resolve(STORAGE_A);
    await init;
    expect(logic.state.settings).toEqual(STORAGE_B);
    await logic.cleanup();
  });
});

describe("SelfHostingUpdateOverlayLogic Effect cancellation and Rule W survival", () => {
  it("cancels the previous instance update check when switching profiles", async () => {
    const checkA = Promise.withResolvers<typeof PROMPT_A>();
    let signalA: AbortSignal | undefined;
    const check = vi.fn(
      ({
        publicOrigin,
        signal,
      }: {
        publicOrigin: string;
        signal?: AbortSignal;
      }) => {
        if (publicOrigin === ORIGIN_A) {
          signalA = signal;
          return checkA.promise;
        }
        return Promise.resolve(PROMPT_B);
      },
    );
    const auth = { refreshIdToken: async () => ({ accessToken: "token-1" }) };
    const logic = new SelfHostingUpdateOverlayLogic({
      logger: { error: vi.fn() },
      adminUpdate: {
        check,
        saveChoice: vi.fn(),
        requestUpdate: vi.fn(),
      },
      initialInputs: { auth, runtime: RUNTIME_A },
    } as never);

    const init = logic.initialize();
    await vi.waitFor(() => {
      expect(signalA).toBeDefined();
    });

    logic.receiveInputs({ auth, runtime: RUNTIME_B } as never);
    await vi.waitFor(() => {
      expect(logic.state.release?.version).toBe("2.1.0");
    });
    expect(signalA?.aborted).toBe(true);

    checkA.resolve(PROMPT_A);
    await init;
    expect(logic.state.release?.version).toBe("2.1.0");
    await logic.cleanup();
  });

  it("finishes submitted saveChoice and requestUpdate writes after cleanup (Rule W)", async () => {
    const saveGate = Promise.withResolvers<{
      autoUpdates: boolean;
      dismissedVersion: string | null;
    }>();
    const requestUpdate = vi.fn(async () => ({
      state: PROMPT_A.state,
      release: PROMPT_A.release,
    }));
    const saveChoice = vi.fn(() => saveGate.promise);
    const auth = { refreshIdToken: async () => ({ accessToken: "token-1" }) };
    const logic = new SelfHostingUpdateOverlayLogic({
      logger: { error: vi.fn() },
      adminUpdate: {
        check: vi.fn(async () => PROMPT_A),
        saveChoice,
        requestUpdate,
      },
      initialInputs: { auth, runtime: RUNTIME_A },
    } as never);

    await logic.initialize();
    expect(logic.state.visible).toBe(true);

    const updating = logic.updateNow();
    await vi.waitFor(() => {
      expect(saveChoice).toHaveBeenCalledTimes(1);
    });

    await logic.cleanup();
    saveGate.resolve({ autoUpdates: false, dismissedVersion: null });
    await updating;

    expect(requestUpdate).toHaveBeenCalledExactlyOnceWith({
      publicOrigin: ORIGIN_A,
      accessToken: "token-1",
    });
  });
});

describe("PerformanceCardLogic polling teardown", () => {
  it("stops pending status polling cleanly on cleanup", async () => {
    vi.useFakeTimers();
    (globalThis as Record<string, unknown>)[MEMEX_RUNTIME_CONFIG_GLOBAL] =
      RUNTIME_A;

    const pendingResponse = {
      catalogue: { presets: [], settings: [] },
      current: { preset: "balanced", values: {} },
      pending: {
        requestId: "req-1",
        requestedAt: "2026-01-01T00:00:00.000Z",
        requestedBy: "admin@example.com",
      },
      lastResult: null,
    } as unknown as MemexPerformanceStatusResponse;

    const getPerformance = vi.fn(async () => pendingResponse);
    const logic = new PerformanceCardLogic({
      bgModules: { errorHandling: { events: { emitDetached: vi.fn() } } },
      adminUpdate: {
        getPerformance,
        savePerformance: vi.fn(),
      },
      initialInputs: {
        auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
      },
    } as never);

    await logic.initialize();
    expect(getPerformance).toHaveBeenCalledTimes(1);

    await logic.cleanup();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(getPerformance).toHaveBeenCalledTimes(1);
  });
});

describe("BackendProfilesPageLogic polling teardown, profile switch, and Rule W", () => {
  it("stops server update polling on cleanup and finishes submitted update requests (Rule W)", async () => {
    vi.useFakeTimers();
    const updateRequestGate = Promise.withResolvers<{
      ok: boolean;
      update: { status: "running"; fromVersion: string };
    }>();
    let statusCalls = 0;

    const sendMessage = vi.fn(async (command: { action: string }) => {
      if (command.action === "list") {
        return {
          ok: true,
          store: {
            activeProfileId: "p1",
            defaultPublicOrigin: ORIGIN_A,
            profiles: [],
          },
          compatibility: {},
        };
      }
      if (command.action === "server-update-status") {
        statusCalls += 1;
        return {
          ok: true,
          serverUpdate: {
            required: true,
            isAdmin: true,
            signedIn: true,
            update: { status: "running", fromVersion: "1.0.0" },
            completed: null,
          },
        };
      }
      if (command.action === "request-server-update") {
        return updateRequestGate.promise;
      }
      return { ok: true };
    });

    vi.stubGlobal("chrome", { runtime: { sendMessage } });

    const logic = new BackendProfilesPageLogic({
      bgModules: { errorHandling: { events: { emitDetached: vi.fn() } } },
    } as never);

    await logic.initialize();
    await vi.waitFor(() => {
      expect(statusCalls).toBe(1);
    });

    const updating = logic.updateServer();
    await vi.waitFor(() => {
      expect(sendMessage).toHaveBeenCalledWith(
        expect.objectContaining({ action: "request-server-update" }),
      );
    });

    await logic.cleanup();
    updateRequestGate.resolve({
      ok: true,
      update: { status: "running", fromVersion: "1.0.0" },
    });
    await updating;

    await vi.advanceTimersByTimeAsync(15_000);
    expect(statusCalls).toBe(1);
  });
});

describe("malformed answers of an older server", () => {
  it("shows and reports an error for performance settings without a catalogue", async () => {
    (globalThis as Record<string, unknown>)[MEMEX_RUNTIME_CONFIG_GLOBAL] =
      RUNTIME_A;
    const captureError = vi.fn();
    const logic = new PerformanceCardLogic({
      bgModules: { errorHandling: { events: { emitDetached: captureError } } },
      adminUpdate: { getPerformance: async () => ({}) },
      initialInputs: {
        auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
      },
    } as never);
    await logic.initialize();
    expect(logic.state.loadState).toBe("error");
    expect(logic.state.loadError).not.toBeNull();
    expect(captureError).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });

  it("ends the update check with an error for a prompt without a state", async () => {
    const error = vi.fn();
    const logic = new SelfHostingUpdateOverlayLogic({
      logger: { error },
      adminUpdate: { check: async () => ({}) },
      initialInputs: {
        auth: { refreshIdToken: async () => ({ accessToken: "token-1" }) },
        runtime: RUNTIME_A,
      },
    } as never);
    await logic.initialize();
    expect(logic.state.refreshState).toBe("error");
    expect(error).toHaveBeenCalledTimes(1);
    await logic.cleanup();
  });
});
