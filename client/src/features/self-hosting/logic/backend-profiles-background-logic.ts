import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import type { ExtensionPermissionsServiceInterface } from "../services/types";
import type {
  BackendProfilesStorage,
  ServerRemoval,
} from "../storage/backend-profiles-storage";
import {
  keepCompatibilityOfServers,
  type MemexBackendProfileStore,
  type MemexStoredCompatibility,
} from "../utils/profiles";
import { SERVER_NOT_IN_LIST } from "../utils/server-error";

type Dependencies = {
  storage: { backendProfiles: BackendProfilesStorage };
  services: { extensionPermissions: ExtensionPermissionsServiceInterface };
};

export class BackendProfilesBackgroundLogic extends Logic<
  Dependencies,
  Record<string, never>
> {
  constructor(deps: Dependencies) {
    super({ deps, initialState: {} });
  }

  /**
   * Keeps the answer beside the answers of the other servers. A server can
   * answer after its removal, and that answer is dropped.
   */
  storeCompatibility(
    compatibility: MemexStoredCompatibility,
  ): Effect.Effect<void, unknown> {
    return this.deps.storage.backendProfiles.updateCompatibility(
      ({ servers, compatibility: existing }) =>
        servers.some(({ id }) => id === compatibility.profileId)
          ? { ...existing, [compatibility.profileId]: compatibility }
          : null,
    );
  }

  removeServer(profileId: string): Effect.Effect<void, unknown> {
    const { backendProfiles } = this.deps.storage;
    const { extensionPermissions } = this.deps.services;
    return backendProfiles.withServersLock(
      backendProfiles
        .removeServer({
          plan: (store) => planRemoval(store, profileId),
          keepCompatibility: keepCompatibilityOfServers,
        })
        .pipe(
          Effect.flatMap((removal) =>
            removeUnusedOrigins(extensionPermissions, removal),
          ),
        ),
    );
  }
}

function planRemoval(
  store: MemexBackendProfileStore | null,
  profileId: string,
): ServerRemoval {
  const removed = store?.profiles.find(({ id }) => id === profileId);
  if (!store || !removed) throw new Error(SERVER_NOT_IN_LIST);
  const defaultOrigin = store.defaultPublicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN;
  if (
    removed.kind === "hosted" ||
    removed.discovery.publicOrigin === defaultOrigin
  ) {
    throw new Error("The default Memex server cannot be removed");
  }
  const profiles = store.profiles.filter(({ id }) => id !== profileId);
  const activeProfileId =
    store.activeProfileId === profileId
      ? profiles.find(
          ({ discovery }) => discovery.publicOrigin === defaultOrigin,
        )?.id
      : store.activeProfileId;
  if (!activeProfileId) {
    throw new Error("There is no other Memex server to switch to.");
  }
  return { removed, store: { ...store, profiles, activeProfileId } };
}

function removeUnusedOrigins(
  permissions: ExtensionPermissionsServiceInterface,
  { removed, store }: ServerRemoval,
): Effect.Effect<void> {
  const retained = new Set(
    store.profiles.flatMap(({ discovery }) => discovery.permissionOrigins),
  );
  const origins = removed.discovery.permissionOrigins.filter(
    (origin) => !retained.has(origin),
  );
  // Chrome rejects removal of origins required by the manifest, including <all_urls>.
  return origins.length === 0
    ? Effect.void
    : permissions.removeOrigins(origins).pipe(Effect.ignore);
}
