import { Effect } from "effect";
import { MEMEX_MIN_SERVER_VERSION } from "@app/common/features/self-hosting/utils/min-server-version";
import { compareMemexVersions } from "@app/common/features/self-hosting/utils/version";
import {
  MEMEX_COMPATIBILITY_STORAGE_KEY,
  memexStoredCompatibilitySchema,
  type MemexStoredCompatibility,
} from "./profiles";
import type { BackendProfileHttpServiceInterface } from "../services/types";
import { attempt } from "./attempt";
import {
  readExtensionStorage,
  withStorageLock,
  writeExtensionStorage,
} from "./extension-storage";
import { loadBackendProfileStore } from "./extension/backend-profile-store";

export type CompatibilityStore = Record<string, MemexStoredCompatibility>;

/** Keeps the answer beside the answers of the other servers. */
export function storeCompatibility(
  compatibility: MemexStoredCompatibility,
): Effect.Effect<void, unknown> {
  return withStorageLock(
    MEMEX_COMPATIBILITY_STORAGE_KEY,
    Effect.gen(function* () {
      const existing = yield* readExtensionStorage<CompatibilityStore>(
        MEMEX_COMPATIBILITY_STORAGE_KEY,
      );
      yield* writeExtensionStorage(MEMEX_COMPATIBILITY_STORAGE_KEY, {
        ...existing,
        [compatibility.profileId]: compatibility,
      });
    }),
  );
}

/** Asks the server of a profile, by default the active one, and keeps its answer. */
export function checkProfileCompatibility({
  backendProfileHttp,
  profileId,
}: {
  backendProfileHttp: Pick<
    BackendProfileHttpServiceInterface,
    "getCompatibility"
  >;
  profileId?: string;
}): Effect.Effect<MemexStoredCompatibility, unknown> {
  return Effect.gen(function* () {
    const store = yield* loadBackendProfileStore();
    const id = profileId || store.activeProfileId;
    const profile = store.profiles.find((entry) => entry.id === id);
    if (!profile) {
      return yield* Effect.fail(new Error("Backend profile does not exist"));
    }
    const extensionVersion = chrome.runtime.getManifest().version;
    if (profile.kind === "hosted") {
      return {
        profileId: profile.id,
        status: "compatible",
        blocked: false,
        componentToUpdate: null,
        message: "The extension is connected to Memex Cloud.",
        serverVersion: profile.discovery.serverVersion,
        extensionVersion,
        checkedAt: Date.now(),
      };
    }

    const answer = yield* attempt((signal) =>
      backendProfileHttp.getCompatibility({
        publicOrigin: profile.discovery.publicOrigin,
        extensionVersion,
        instanceId: profile.discovery.instanceId,
        signal,
      }),
    );
    const compatibility = yield* Effect.try({
      try: () => readCompatibility(profile.id, extensionVersion, answer),
      catch: (error) => error,
    });
    yield* storeCompatibility(compatibility);
    return compatibility;
  });
}

function readCompatibility(
  profileId: string,
  extensionVersion: string,
  parsed: Awaited<
    ReturnType<BackendProfileHttpServiceInterface["getCompatibility"]>
  >,
): MemexStoredCompatibility {
  // An older server cannot know that this extension needs a newer one.
  const serverTooOld =
    !parsed.blocked &&
    compareMemexVersions(parsed.serverVersion, MEMEX_MIN_SERVER_VERSION) < 0;
  return memexStoredCompatibilitySchema.parse({
    profileId,
    status: serverTooOld
      ? "server_update_required"
      : "errorCode" in parsed
        ? parsed.errorCode
        : parsed.status,
    blocked: serverTooOld || parsed.blocked,
    componentToUpdate: serverTooOld ? "server" : parsed.componentToUpdate,
    message: serverTooOld
      ? `This extension needs Memex server ${MEMEX_MIN_SERVER_VERSION} or newer. The server runs ${parsed.serverVersion}.`
      : parsed.message,
    serverVersion: parsed.serverVersion,
    extensionVersion,
    checkedAt: Date.now(),
    ...("helpUrl" in parsed && parsed.helpUrl
      ? { helpUrl: parsed.helpUrl }
      : {}),
  });
}
