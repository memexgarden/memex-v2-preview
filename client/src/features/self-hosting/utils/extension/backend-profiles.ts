import { Cause, Effect } from "effect";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { MemexAuthSessionClient } from "@/features/auth/types";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { hasConfiguredExternalOrigin } from "./configured-external-origins";
export {
  resolveConfiguredExternalOrigins,
  isConfiguredExternalOriginSync,
} from "./configured-external-origins";
import type { MemexInstanceDiscovery } from "@app/common/features/self-hosting/utils/contracts";
import {
  MEMEX_COMPATIBILITY_STORAGE_KEY,
  createMemexBackendProfile,
  type CompatibilityStore,
  type MemexBackendProfile,
  type MemexBackendProfileStore,
  type MemexStoredCompatibility,
} from "@/features/self-hosting/utils/profiles";
import {
  requestExtensionUpdateIfAvailable,
  showCompatibility,
} from "./compatibility-signal";
import { createMemexWebRuntimeConfig } from "@app/common/features/self-hosting/utils/runtime-config";
import {
  MEMEX_RUNTIME_CONFIG_GLOBAL,
  type GlobalWithMemexWebRuntimeConfig,
} from "@app/common/features/self-hosting/types";
import { createServerUpdateRuntime } from "./server-update";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type {
  AdminUpdateServiceInterface,
  BackendProfileHttpServiceInterface,
  ExtensionUpdateServiceInterface,
} from "../../services/types";
export { setServerUpdateErrorHandling } from "./server-update";
import type {
  MemexServerUpdateNoticeMessage,
  MemexServerUpdateNoticeResponse,
} from "./server-update-messages";
import type { MemexBackendProfileCommand } from "../backend-profile-command";
import type { BackendProfileWakeEvents } from "./backend-profile-wake-events";
import {
  beginExtensionPairing,
  completeExtensionPairing,
} from "../extension-pairing";
import { attempt } from "../attempt";
import { discoverServer } from "../discover-server";
import { parseServerAddress } from "../server-address";
import { SERVER_NOT_IN_LIST } from "../server-error";
import { readExtensionStorage } from "../extension-storage";
import { HOSTED_INSTANCE_ID } from "../hosted-discovery";
import {
  getDefaultOrigin,
  loadBackendProfileStore,
  readBackendProfileStore,
  saveBackendProfileStore,
  withBackendProfileStoreLock,
} from "./backend-profile-store";
export { configureExtensionBackendProfiles } from "./backend-profile-store";
import { checkProfileCompatibility } from "../profile-compatibility";
import type { BackendProfilesBackgroundLogic } from "../../logic/backend-profiles-background-logic";

/** Only the extension's own pages, never a content script in a web page. */
function isExtensionPageSender(sender: chrome.runtime.MessageSender): boolean {
  if (sender.id !== chrome.runtime.id || !sender.url) return false;
  try {
    return (
      new URL(sender.url).origin === new URL(chrome.runtime.getURL("/")).origin
    );
  } catch {
    return false;
  }
}

const isServerChange = ({ action }: MemexBackendProfileCommand) =>
  action === "add" ||
  action === "switch" ||
  action === "remove" ||
  action === "begin-pairing";

/** Asks a new custom default server before it takes the lock. */
function persistDefaultServer(): Effect.Effect<
  MemexBackendProfileStore,
  unknown
> {
  return Effect.gen(function* () {
    const first = yield* readBackendProfileStore();
    if (first.isStored) return first.store;
    const defaultOrigin = getDefaultOrigin();
    return yield* withBackendProfileStoreLock(
      Effect.gen(function* () {
        const { store, isStored } = yield* readBackendProfileStore(
          first.store.profiles.find(
            (entry) => entry.discovery.publicOrigin === defaultOrigin,
          ),
        );
        if (!isStored) yield* saveBackendProfileStore(store);
        return store;
      }),
    );
  });
}

function applyProfileRuntime(profile: MemexBackendProfile): void {
  (globalThis as GlobalWithMemexWebRuntimeConfig)[MEMEX_RUNTIME_CONFIG_GLOBAL] =
    createMemexWebRuntimeConfig(profile.discovery, profile.authStorageKey);
}

export function initializeExtensionBackendProfile(
  options: { persistDefault?: boolean } = {},
): Promise<MemexBackendProfile> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      // Content scripts share the store with the worker but run on page origins.
      const store = yield* options.persistDefault
        ? persistDefaultServer()
        : loadBackendProfileStore();
      const active =
        store.profiles.find(
          (profile) => profile.id === store.activeProfileId,
        ) ?? store.profiles[0];
      if (!active) {
        return yield* Effect.fail(
          new Error("No Memex backend profile is configured"),
        );
      }
      applyProfileRuntime(active);
      return active;
    }),
  );
}

export function getActiveBackendProfileEffect(): Effect.Effect<
  MemexBackendProfile,
  unknown
> {
  return Effect.gen(function* () {
    const store = yield* loadBackendProfileStore();
    const profile = store.profiles.find(
      (candidate) => candidate.id === store.activeProfileId,
    );
    return (
      profile ??
      (yield* Effect.fail(new Error("Active Memex backend profile is missing")))
    );
  });
}

export const getActiveBackendProfile = (): Promise<MemexBackendProfile> =>
  runBoundaryEffect(getActiveBackendProfileEffect());

export function addBackendProfile(
  originInput: string,
): Effect.Effect<MemexBackendProfile, unknown> {
  return Effect.gen(function* () {
    const origin = yield* Effect.try({
      try: () => parseServerAddress(originInput),
      catch: (error) => error,
    });
    const discovery = yield* discoverServer(origin);
    return yield* withBackendProfileStoreLock(
      storeDiscoveredProfile(origin, discovery),
    );
  });
}

function storeDiscoveredProfile(
  origin: string,
  discovery: MemexInstanceDiscovery,
): Effect.Effect<MemexBackendProfile, unknown> {
  return Effect.gen(function* () {
    // The instance ID selects the stored profile, so a server must not be
    // able to claim one that belongs to another backend.
    const store = yield* loadBackendProfileStore();
    const existing = store.profiles.find(
      (entry) => entry.id === discovery.instanceId,
    );
    if (
      discovery.instanceId === HOSTED_INSTANCE_ID ||
      (existing &&
        (existing.kind !== "self-hosted" ||
          existing.discovery.publicOrigin !== discovery.publicOrigin))
    ) {
      return yield* Effect.fail(
        new Error(
          `${new URL(discovery.publicOrigin).host} has the same ID as another server in the list, so Memex cannot add it.`,
        ),
      );
    }
    const isPermitted = yield* attempt(() =>
      chrome.permissions.contains({ origins: discovery.permissionOrigins }),
    );
    if (!isPermitted) {
      return yield* Effect.fail(
        new Error(
          "Allow Memex to access this address, then add the server again.",
        ),
      );
    }

    const profile = yield* Effect.try({
      try: () => createMemexBackendProfile({ discovery, kind: "self-hosted" }),
      catch: (error) => error,
    });
    if (existing) {
      profile.createdAt = existing.createdAt;
      if (existing.discovery.publicOrigin === origin) {
        profile.authStorageKey = existing.authStorageKey;
      }
    }
    const profiles = existing
      ? store.profiles.map((entry) =>
          entry.id === profile.id ? profile : entry,
        )
      : [...store.profiles, profile];
    yield* saveBackendProfileStore({
      ...store,
      profiles,
      activeProfileId: profile.id,
    });
    return profile;
  });
}

function switchBackendProfile(profileId: string): Effect.Effect<void, unknown> {
  return withBackendProfileStoreLock(
    Effect.gen(function* () {
      const store = yield* loadBackendProfileStore();
      const now = Date.now();
      if (!store.profiles.some((profile) => profile.id === profileId)) {
        return yield* Effect.fail(new Error(SERVER_NOT_IN_LIST));
      }
      yield* saveBackendProfileStore({
        ...store,
        activeProfileId: profileId,
        profiles: store.profiles.map((profile) =>
          profile.id === profileId ? { ...profile, lastUsedAt: now } : profile,
        ),
      });
    }),
  );
}

function refreshBackendProfileDiscovery(
  profileId: string,
): Effect.Effect<void, unknown> {
  const readProfile = Effect.gen(function* () {
    const store = yield* loadBackendProfileStore();
    const profile = store.profiles.find((entry) => entry.id === profileId);
    if (!profile) {
      return yield* Effect.fail(new Error(SERVER_NOT_IN_LIST));
    }
    return { store, profile };
  });
  return Effect.gen(function* () {
    // The server can take many seconds, so the lock comes after its answer.
    const { profile } = yield* readProfile;
    const { publicOrigin, instanceId } = profile.discovery;
    const discovery = yield* discoverServer(publicOrigin);
    if (discovery.instanceId !== instanceId) {
      return yield* Effect.fail(
        new Error("The server reports a different instance"),
      );
    }
    yield* withBackendProfileStoreLock(
      Effect.gen(function* () {
        const { store, profile: current } = yield* readProfile;
        if (current.discovery.publicOrigin !== publicOrigin) {
          return yield* Effect.fail(
            new Error("The server reports a different instance"),
          );
        }
        yield* saveBackendProfileStore({
          ...store,
          profiles: store.profiles.map((entry) =>
            entry.id === profileId ? { ...entry, discovery } : entry,
          ),
        });
      }),
    );
  });
}

export async function isConfiguredExternalOrigin(
  senderUrl: string | undefined,
): Promise<boolean> {
  if (!senderUrl) return false;
  let origin: string;
  try {
    origin = new URL(senderUrl).origin;
  } catch {
    return false;
  }
  await runBoundaryEffect(loadBackendProfileStore());
  return hasConfiguredExternalOrigin(origin);
}

export function applyActiveProfileCompatibility({
  compatibility,
  extensionUpdate,
}: {
  compatibility: MemexStoredCompatibility;
  extensionUpdate: ExtensionUpdateServiceInterface;
}): Effect.Effect<void, unknown> {
  return Effect.gen(function* () {
    const isExtensionTooOld = yield* withBackendProfileStoreLock(
      Effect.gen(function* () {
        const store = yield* loadBackendProfileStore();
        if (compatibility.profileId !== store.activeProfileId) return false;
        yield* showCompatibility({ compatibility, extensionUpdate });
        return (
          compatibility.blocked &&
          compatibility.componentToUpdate === "extension"
        );
      }),
    );
    // The browser asks its extension store, so this runs without the lock.
    if (isExtensionTooOld) {
      yield* requestExtensionUpdateIfAvailable(extensionUpdate);
    }
  });
}

export function setupBackendProfileRuntime(params: {
  wakeEvents: BackendProfileWakeEvents;
  logger: LoggerServiceInterface;
  auth: Pick<MemexAuthSessionClient, "getSession">;
  getPairingAuth: (
    profile: MemexBackendProfile,
  ) => Pick<MemexAuthSessionClient, "restoreSession">;
  adminUpdate: AdminUpdateServiceInterface;
  backendProfiles: BackendProfilesBackgroundLogic;
  backendProfileHttp: BackendProfileHttpServiceInterface;
  extensionUpdate: ExtensionUpdateServiceInterface;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
}) {
  const {
    wakeEvents,
    auth,
    adminUpdate,
    backendProfiles,
    backendProfileHttp,
    extensionUpdate,
  } = params;
  const checkCompatibility = (profileId?: string) =>
    checkProfileCompatibility({
      backendProfileHttp,
      backendProfiles,
      profileId,
    });
  const pairings = new LatestRequest(new AbortController().signal);
  const contextMenuId = "memex-backend-profile-settings";
  const ensureContextMenu = () => {
    chrome.contextMenus.remove(contextMenuId, () => {
      void chrome.runtime.lastError;
      chrome.contextMenus.create({
        id: contextMenuId,
        title: "Memex server settings",
        contexts: ["action"],
      });
    });
  };
  ensureContextMenu();
  wakeEvents.contextMenuClicked.addListener((info) => {
    if (info.menuItemId !== contextMenuId) return;
    void chrome.tabs.create({
      url: chrome.runtime.getURL("options.html#instances"),
    });
  });

  const serverUpdate = createServerUpdateRuntime({
    logger: params.logger,
    auth,
    adminUpdate,
    extensionUpdate,
    getActiveProfile: getActiveBackendProfileEffect,
    checkCompatibility,
    applyCompatibility: (compatibility) =>
      applyActiveProfileCompatibility({ compatibility, extensionUpdate }),
    refreshProfileDiscovery: refreshBackendProfileDiscovery,
  });

  wakeEvents.updateNotice.handle((message, sender, sendResponse) => {
    const notice = message as MemexServerUpdateNoticeMessage;
    const answer = Effect.gen(function* () {
      if (sender.id !== chrome.runtime.id) {
        return yield* Effect.fail(
          new Error("Server update notices come from Memex only"),
        );
      }
      if (notice.action === "open-settings") {
        yield* serverUpdate.openSettingsPage();
        return { ok: true } satisfies MemexServerUpdateNoticeResponse;
      }
      const status = yield* serverUpdate.status();
      return {
        ok: true,
        required: status.required,
        isAdmin: status.isAdmin,
        signedIn: status.signedIn,
      } satisfies MemexServerUpdateNoticeResponse;
    });
    void runBoundaryEffect(answer)
      .then((result) => sendResponse(result))
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        } satisfies MemexServerUpdateNoticeResponse),
      );
  });

  const reloadSoon = () => setTimeout(() => chrome.runtime.reload(), 250);
  const answerCommand = (
    command: MemexBackendProfileCommand,
    sender: chrome.runtime.MessageSender,
  ): Effect.Effect<Record<string, unknown>, unknown> =>
    Effect.gen(function* () {
      if (!isExtensionPageSender(sender)) {
        return yield* Effect.fail(
          new Error(
            "Only pages from this extension can change server settings",
          ),
        );
      }
      if (command.action === "server-update-status") {
        return { serverUpdate: yield* serverUpdate.pageStatus() };
      }
      if (command.action === "request-server-update") {
        return { update: yield* serverUpdate.request() };
      }
      if (command.action === "list") {
        return {
          store: yield* loadBackendProfileStore(),
          compatibility:
            (yield* readExtensionStorage<CompatibilityStore>(
              MEMEX_COMPATIBILITY_STORAGE_KEY,
            )) ?? {},
        };
      }
      if (command.action === "add") {
        const profile = yield* addBackendProfile(command.origin);
        reloadSoon();
        return { profile, reloadRequired: true };
      }
      if (command.action === "switch") {
        yield* switchBackendProfile(command.profileId);
        reloadSoon();
        return { reloadRequired: true };
      }
      if (command.action === "remove") {
        yield* backendProfiles.removeServer(command.profileId);
        reloadSoon();
        return { reloadRequired: true };
      }
      if (command.action === "begin-pairing") {
        const url = yield* beginExtensionPairing(command.profileId);
        yield* attempt(() => chrome.tabs.create({ url }));
        return { opened: true };
      }
      const compatibility = yield* checkCompatibility(command.profileId);
      yield* applyActiveProfileCompatibility({
        compatibility,
        extensionUpdate,
      });
      return { compatibility };
    });

  wakeEvents.command.handle((message, sender, sendResponse) => {
    const command = message as MemexBackendProfileCommand;
    const answer = answerCommand(command, sender).pipe(
      Effect.tapCause((cause) =>
        Effect.sync(() => {
          if (!isServerChange(command)) return;
          // The page can be closed, so the report must not depend on it. A
          // wrong address also fails here.
          params.errorHandling.captureError(Cause.squash(cause), {
            context: "self-hosting:change-servers",
            errorClass: "yellow",
          });
        }),
      ),
    );
    void runBoundaryEffect(answer)
      .then((result) => sendResponse({ ok: true, ...result }))
      .catch((error: unknown) =>
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
  });

  wakeEvents.pairing.handle((message, sender, sendResponse) => {
    void runBoundaryEffect(
      completeExtensionPairing({
        message,
        sender,
        backendProfileHttp,
        getPairingAuth: params.getPairingAuth,
        startExchange: () => pairings.start(),
      }),
    )
      .then((result) => sendResponse(result))
      .catch((error: unknown) =>
        sendResponse({
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  });
  return { checkCompatibility };
}
