/** Starts the extension's backend profile runtime on a fake browser. */
import { Effect } from "effect";
import { vi } from "vitest";
import { MemexAuthClientService } from "@/features/auth/services/memex-auth-client-service";
import { ExtensionAuthSessionStorage } from "@/features/auth/storage/extension-auth-session-storage";
import { createInstanceAuthRequest } from "@/features/auth/utils/instance-api";
import { BackendProfilesBackgroundLogic } from "../../logic/backend-profiles-background-logic";
import { ChromeExtensionPermissionsService } from "../../services/chrome-extension-permissions-service";
import { BackendProfilesStorage } from "../../storage/backend-profiles-storage";
import { createMemexBackendProfile } from "../profiles";
import {
  configureExtensionBackendProfiles,
  setupBackendProfileRuntime,
} from "./backend-profiles";
import { holdBackendProfileWakeEvents } from "./backend-profile-wake-events";
import {
  EXTENSION_ID,
  installExtensionBrowser,
  instanceDiscovery,
  sessionTokens,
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

/** The session client that the background makes for a server it pairs with. */
const createPairingAuth: Runtime["getPairingAuth"] = (profile) =>
  new MemexAuthClientService({
    request: createInstanceAuthRequest({
      getApiUrl: () => profile.discovery.publicOrigin,
      getPublishableKey: () => profile.discovery.publishableKey,
    }),
    storageKey: profile.authStorageKey,
    storage: new ExtensionAuthSessionStorage({
      getStorageArea: () => chrome.storage.local,
    }),
    detectSessionInUrl: false,
    lock: navigator.locks,
    observeStorage: () => () => undefined,
    reportError: (error) => {
      throw error;
    },
  });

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
  const backendProfiles = new BackendProfilesBackgroundLogic({
    storage: {
      backendProfiles: new BackendProfilesStorage({
        storage: chrome.storage.local,
        locks: navigator.locks,
      }),
    },
    services: {
      extensionPermissions: new ChromeExtensionPermissionsService({
        permissions: chrome.permissions,
      }),
    },
  });
  const http = {
    getCompatibility:
      vi.fn<Runtime["backendProfileHttp"]["getCompatibility"]>(),
    exchangePairingCode:
      vi.fn<Runtime["backendProfileHttp"]["exchangePairingCode"]>(),
  };
  const adminUpdate = {
    serverVersion: vi.fn<Runtime["adminUpdate"]["serverVersion"]>(),
    status: vi.fn<Runtime["adminUpdate"]["status"]>(() => Effect.succeed({})),
    requestUpdate: vi.fn<Runtime["adminUpdate"]["requestUpdate"]>(),
  };
  const captureError = vi.fn<Runtime["errorHandling"]["captureError"]>();
  const logError = vi.fn<Runtime["logger"]["error"]>();
  const command = (
    fields: Record<string, unknown>,
    sender: chrome.runtime.MessageSender = browser.extensionPage,
  ) =>
    browser.send({ type: "MEMEX_BACKEND_PROFILE_COMMAND", ...fields }, sender);
  /** The message of the content script on the pairing page of a server. */
  const pair = (
    { origin, ...message }: { origin: string } & Record<string, unknown>,
    sender: Record<string, unknown> = {},
  ) =>
    browser.send(
      {
        type: "MEMEX_EXTENSION_PAIRING_READY",
        code: "c".repeat(40),
        ...message,
      },
      {
        id: EXTENSION_ID,
        frameId: 0,
        tab: { id: 7 },
        url: `${origin}/auth/extension-pairing`,
        ...sender,
      } as chrome.runtime.MessageSender,
    );
  const beginPairing = async (profileId: string): Promise<string> => {
    await command({ action: "begin-pairing", profileId });
    const page = new URL(browser.openedTabs.at(-1)!);
    return page.searchParams.get("nonce")!;
  };
  return {
    browser,
    backendProfiles,
    http,
    adminUpdate,
    logError,
    captureError,
    command,
    pair,
    beginPairing,
    async signIn(origin: string, id: string, accountId: string) {
      http.exchangePairingCode.mockReturnValueOnce(
        Effect.succeed(sessionTokens(accountId)),
      );
      return pair({ origin, instanceId: id, nonce: await beginPairing(id) });
    },
    /** The account of the session that the browser keeps for a server. */
    signedInAccount(origin: string, id: string): string | undefined {
      const session = browser.stored(`memex-auth:${id}:${origin}`);
      return session ? JSON.parse(String(session)).user.id : undefined;
    },
    /** Signs in as the background does through the sign-in link of the browser. */
    async signInThroughLink(origin: string, id: string, accountId: string) {
      const { accessToken, refreshToken } = sessionTokens(accountId);
      const profile = createMemexBackendProfile({
        discovery: instanceDiscovery(origin, id),
        kind: "self-hosted",
      });
      await createPairingAuth(profile).restoreSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });
    },
    /** A self-hosted server that answers and that the user gave access to. */
    addServer(origin: string, id: string): void {
      browser.instances.set(origin, instanceDiscovery(origin, id));
      browser.grantedOrigins.add(`${origin}/*`);
    },
    startBackground(): void {
      setupBackendProfileRuntime({
        wakeEvents: holdBackendProfileWakeEvents(chrome),
        logger: { error: logError } as Partial<
          Runtime["logger"]
        > as Runtime["logger"],
        auth: {
          getSession: async () =>
            ({ access_token: "token" }) as Awaited<
              ReturnType<Runtime["auth"]["getSession"]>
            >,
        },
        getPairingAuth: createPairingAuth,
        adminUpdate: adminUpdate as Partial<
          Runtime["adminUpdate"]
        > as Runtime["adminUpdate"],
        backendProfiles,
        backendProfileHttp: http,
        extensionUpdate: browser.extensionUpdate,
        errorHandling: { captureError },
      });
    },
  };
}

/** Ends the locks that the extension holds, as its reload does. */
export async function endExtensionLocks(): Promise<void> {
  const { held = [] } = await navigator.locks.query();
  await Promise.all(
    held.map(({ name }) =>
      navigator.locks.request(name!, { steal: true }, () => undefined),
    ),
  );
}

export function disposeBackendProfileRuntime(): void {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(globalThis, RUNTIME_CONFIG);
}
