import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/types";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  SELECTED_MOBILE_ORIGIN_KEY,
  readBootStorage,
} from "~/features/core/live/boot-storage";
import { storeSelectedMobileOrigin } from "~/features/core/live/backend-instance-storage";
import { createMobileInstanceSelection } from "~/features/core/live/mobile-instance-selection";
import { MobileInstanceBackgroundLogic } from "~/features/welcome/logic/mobile-instance-background-logic";
import { setupTestServices } from "../tests/test-services";
import { InstanceRecoveryLogic } from "./instance-recovery-logic";

const device = vi.hoisted(() => ({ stored: new Map<string, string>() }));

vi.mock("@react-native-async-storage/async-storage", () => ({
  default: {
    getItem: async (key: string) => device.stored.get(key) ?? null,
    multiGet: async (keys: string[]) =>
      keys.map((key) => [key, device.stored.get(key) ?? null]),
    setItem: async (key: string, value: string) => {
      device.stored.set(key, value);
    },
    removeItem: async (key: string) => {
      device.stored.delete(key);
    },
  },
}));

const TEAM_ORIGIN = "https://team.example";
const TEAM_SERVER: MemexInstanceDiscovery = {
  schemaVersion: 2,
  instanceId: "11111111-1111-4111-8111-111111111111",
  displayName: "Team Memex",
  serverVersion: "2.1.0",
  protocolVersion: 1,
  minExtensionVersion: "1.0.0",
  maxExtensionVersion: null,
  recommendedExtensionVersion: "3.0.0",
  compatibilityUrl: `${TEAM_ORIGIN}/api/compatibility`,
  publicOrigin: TEAM_ORIGIN,
  appUrl: `${TEAM_ORIGIN}/dashboard`,
  apiUrl: `${TEAM_ORIGIN}/api`,
  functionsUrl: `${TEAM_ORIGIN}/api/v1/functions`,
  providerRuntimeUrl: `${TEAM_ORIGIN}/api/provider`,
  transcriptionUrl: `${TEAM_ORIGIN}/api/transcription`,
  publishableKey: "mx_publishable_team",
  authUrl: `${TEAM_ORIGIN}/auth`,
  extensionPairingUrl: `${TEAM_ORIGIN}/auth/extension-pairing`,
  adminUrl: `${TEAM_ORIGIN}/settings`,
  serverUpdateUrl: `${TEAM_ORIGIN}/settings`,
  authApiUrl: `${TEAM_ORIGIN}/api/v1/auth`,
  storageUrl: `${TEAM_ORIGIN}/api/v1/storage`,
  realtimeUrl: "wss://team.example/api/v1/realtime",
  imagesUrl: `${TEAM_ORIGIN}/media`,
  mediaUrl: `${TEAM_ORIGIN}/media`,
  permissionOrigins: [`${TEAM_ORIGIN}/*`],
  extensionIds: ["abcdefghijklmnopabcdefghijklmnop"],
  capabilities: {},
};

/** The server that the app uses at its next start. */
const nextStart = async () =>
  (await readBootStorage()).values.get(SELECTED_MOBILE_ORIGIN_KEY) ?? null;

const serverAnswers = () =>
  vi.stubGlobal("fetch", async () => Response.json(TEAM_SERVER));
const serverIsUnreachable = () =>
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("Network request failed");
  });

/** The app did not start with the team server that the person selected. */
function setupTest() {
  const services = setupTestServices();
  const reloadApp = vi.fn<(reason: string) => Promise<void>>(async () => {});
  const { selectMobileInstance } = createMobileInstanceSelection({
    createRuntime: () => services.nativeRuntime,
    reloadApp,
  });
  const background = new MobileInstanceBackgroundLogic({
    defaultOrigin: services.nativeRuntime.getNativeMobilePublicOrigin(),
    selectedOrigin: TEAM_ORIGIN,
    selectInstance: selectMobileInstance,
  });
  const logic = new InstanceRecoveryLogic({
    failure: {
      status: "failed",
      errorMessage: "Mobile instance setup failed at startup",
      instance: background.remoteInterface.getInstance(),
      mobileInstance: background.remoteInterface,
      services,
    },
  });
  onTestFinished(async () => {
    await logic.cleanup();
    await background.cleanup();
  });
  return {
    logic,
    reloadApp,
    hideSplash: vi.spyOn(services.mobileSystemUI, "hideSplash"),
    captureError: vi.spyOn(services.errorHandling, "captureError"),
  };
}

beforeEach(async () => {
  device.stored.clear();
  await storeSelectedMobileOrigin(TEAM_ORIGIN);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("InstanceRecoveryLogic", () => {
  it("hides the splash without the app shell and reloads the app with the selected server", async () => {
    serverAnswers();
    const { logic, hideSplash, reloadApp } = setupTest();
    await logic.initialize();
    expect(hideSplash).toHaveBeenCalledOnce();

    await logic.retry();
    expect(await nextStart()).toBe(TEAM_ORIGIN);
    expect(reloadApp).toHaveBeenCalledOnce();
    expect(logic.state.retryState).toBe("success");
  });

  it("keeps recovery usable when the splash cannot be hidden", async () => {
    const { logic, hideSplash, captureError, reloadApp } = setupTest();
    const error = new Error(
      "Failed to hide the splash screen for instance recovery",
    );
    hideSplash.mockRejectedValueOnce(error);
    await logic.initialize();
    expect(captureError).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "yellow" }),
    );

    await logic.returnToDefaultInstance();
    expect(await nextStart()).toBeNull();
    expect(reloadApp).toHaveBeenCalledOnce();
    expect(logic.state.returnToDefaultInstanceState).toBe("success");
  });

  it("reports a late retry failure without changing the closed screen", async () => {
    serverAnswers();
    const { logic, reloadApp, captureError } = setupTest();
    await logic.initialize();
    const reload = Promise.withResolvers<void>();
    reloadApp.mockReturnValueOnce(reload.promise);
    const retry = logic.retry();
    await vi.waitFor(() => expect(reloadApp).toHaveBeenCalledOnce());
    expect(logic.state.retryState).toBe("running");
    await logic.cleanup();
    const closed = logic.state;

    const error = new Error("Reload failed");
    reload.reject(error);
    await retry;
    expect(captureError).toHaveBeenCalledWith(
      error,
      expect.objectContaining({ errorClass: "red" }),
    );
    expect(logic.state).toBe(closed);
  });

  it("reports each failure and clears the previous action's error when switching actions", async () => {
    serverIsUnreachable();
    const { logic, reloadApp, captureError } = setupTest();
    await logic.initialize();

    await logic.retry();
    expect(logic.state).toMatchObject({
      retryState: "error",
      retryError: expect.stringContaining("team.example"),
    });
    expect(captureError).toHaveBeenCalledTimes(1);
    expect(reloadApp).not.toHaveBeenCalled();
    expect(await nextStart()).toBe(TEAM_ORIGIN);

    const reloadError = new Error("Reload failed");
    reloadApp.mockRejectedValueOnce(reloadError);
    await logic.returnToDefaultInstance();
    expect(logic.state).toMatchObject({
      retryError: null,
      returnToDefaultInstanceState: "error",
      returnToDefaultInstanceError: reloadError.message,
    });
    expect(captureError).toHaveBeenLastCalledWith(
      reloadError,
      expect.objectContaining({ errorClass: "red" }),
    );
    expect(await nextStart()).toBeNull();

    serverAnswers();
    await logic.retry();
    expect(logic.state).toMatchObject({
      retryState: "success",
      retryError: null,
      returnToDefaultInstanceError: null,
    });
    expect(await nextStart()).toBe(TEAM_ORIGIN);
  });
});
