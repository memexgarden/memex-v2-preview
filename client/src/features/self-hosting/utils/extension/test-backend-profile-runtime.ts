/** Starts the extension's backend profile runtime on a fake browser. */
import { vi } from "vitest";
import {
  configureExtensionBackendProfiles,
  setupBackendProfileRuntime,
} from "./backend-profiles";
import {
  installExtensionBrowser,
  instanceDiscovery,
} from "./test-extension-browser";

export const HOSTED_ID = "00000000-0000-4000-8000-000000000001";
export const HOSTED_ORIGIN = "https://memex.garden";
export const TEAM_ID = "11111111-1111-4111-8111-111111111111";
export const TEAM_ORIGIN = "https://team.example";
export const LAB_ID = "22222222-2222-4222-8222-222222222222";
export const LAB_ORIGIN = "https://lab.example";
export const NOW = Date.UTC(2026, 11, 1);

const RUNTIME_CONFIG = "__memexRuntimeConfig";

type Config = Parameters<typeof configureExtensionBackendProfiles>[0];
type Runtime = Parameters<typeof setupBackendProfileRuntime>[0];
type PairingAuth = ReturnType<Runtime["getPairingAuth"]>;

export function configure(overrides: Partial<Config> = {}): void {
  configureExtensionBackendProfiles({
    hostedAppOrigin: HOSTED_ORIGIN,
    hostedWebAppOrigin: HOSTED_ORIGIN,
    bundledWebAppOrigin: undefined,
    isLocalWebRuntime: false,
    ...overrides,
  });
}

/** The runtime config that the active profile publishes. */
export const runtimeConfig = (): unknown =>
  Reflect.get(globalThis, RUNTIME_CONFIG);

export function createBackendProfileRuntime() {
  vi.useFakeTimers({
    now: NOW,
    toFake: ["Date", "setTimeout", "clearTimeout"],
  });
  vi.stubEnv("VITE_MEMEX_PUBLISHABLE_KEY", "mx_publishable_cloud");
  configure();
  const browser = installExtensionBrowser();
  const http = {
    getCompatibility:
      vi.fn<Runtime["backendProfileHttp"]["getCompatibility"]>(),
    exchangePairingCode:
      vi.fn<Runtime["backendProfileHttp"]["exchangePairingCode"]>(),
  };
  const restoreSession = vi.fn<PairingAuth["restoreSession"]>(
    async () => ({}) as Awaited<ReturnType<PairingAuth["restoreSession"]>>,
  );
  const getPairingAuth = vi.fn<Runtime["getPairingAuth"]>(() => ({
    restoreSession,
  }));
  const adminUpdate = {
    serverVersion: vi.fn<Runtime["adminUpdate"]["serverVersion"]>(),
    status: vi.fn<Runtime["adminUpdate"]["status"]>(async () => ({})),
    requestUpdate: vi.fn<Runtime["adminUpdate"]["requestUpdate"]>(),
  };
  const logError = vi.fn<Runtime["logger"]["error"]>();
  return {
    browser,
    http,
    adminUpdate,
    logError,
    restoreSession,
    getPairingAuth,
    /** A self-hosted server that answers and that the user gave access to. */
    addServer(origin: string, id: string): void {
      browser.instances.set(origin, instanceDiscovery(origin, id));
      browser.grantedOrigins.add(`${origin}/*`);
    },
    startBackground(): void {
      setupBackendProfileRuntime({
        logger: { error: logError } as Partial<
          Runtime["logger"]
        > as Runtime["logger"],
        auth: {
          getSession: async () =>
            ({ access_token: "token" }) as Awaited<
              ReturnType<Runtime["auth"]["getSession"]>
            >,
        },
        getPairingAuth,
        adminUpdate: adminUpdate as Partial<
          Runtime["adminUpdate"]
        > as Runtime["adminUpdate"],
        backendProfileHttp: http,
        extensionUpdate: browser.extensionUpdate,
      });
    },
    command: (
      fields: Record<string, unknown>,
      sender: chrome.runtime.MessageSender = browser.extensionPage,
    ) =>
      browser.send(
        { type: "MEMEX_BACKEND_PROFILE_COMMAND", ...fields },
        sender,
      ),
  };
}

export function disposeBackendProfileRuntime(): void {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, RUNTIME_CONFIG);
}
