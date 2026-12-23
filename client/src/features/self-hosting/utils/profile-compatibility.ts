import { MEMEX_MIN_SERVER_VERSION } from "@app/common/features/self-hosting/utils/min-server-version";
import { compareMemexVersions } from "@app/common/features/self-hosting/utils/version";
import {
  MEMEX_COMPATIBILITY_STORAGE_KEY,
  memexStoredCompatibilitySchema,
  type MemexBackendProfileStore,
  type MemexStoredCompatibility,
} from "./profiles";
import type { BackendProfileHttpServiceInterface } from "../services/types";
import {
  readExtensionStorage,
  writeExtensionStorage,
} from "./extension-storage";

export type CompatibilityStore = Record<string, MemexStoredCompatibility>;

/** Asks the server of a profile, by default the active one, and keeps its answer. */
export async function checkProfileCompatibility({
  backendProfileHttp,
  loadBackendProfileStore,
  profileId,
}: {
  backendProfileHttp: Pick<
    BackendProfileHttpServiceInterface,
    "getCompatibility"
  >;
  loadBackendProfileStore: () => Promise<MemexBackendProfileStore>;
  profileId?: string;
}): Promise<MemexStoredCompatibility> {
  const store = await loadBackendProfileStore();
  const profile = profileId
    ? store.profiles.find((entry) => entry.id === profileId)
    : store.profiles.find((entry) => entry.id === store.activeProfileId);
  if (!profile) throw new Error("Backend profile does not exist");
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

  const parsed = await backendProfileHttp.getCompatibility({
    publicOrigin: profile.discovery.publicOrigin,
    extensionVersion,
    instanceId: profile.discovery.instanceId,
  });
  // An older server cannot know that this extension needs a newer one.
  const serverTooOld =
    !parsed.blocked &&
    compareMemexVersions(parsed.serverVersion, MEMEX_MIN_SERVER_VERSION) < 0;
  const compatibility = memexStoredCompatibilitySchema.parse({
    profileId: profile.id,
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
  const existing =
    (await readExtensionStorage<CompatibilityStore>(
      MEMEX_COMPATIBILITY_STORAGE_KEY,
    )) ?? {};
  await writeExtensionStorage(MEMEX_COMPATIBILITY_STORAGE_KEY, {
    ...existing,
    [profile.id]: compatibility,
  });
  return compatibility;
}
