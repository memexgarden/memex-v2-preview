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
  type MemexBackendProfile,
  type MemexBackendProfileStore,
  type MemexStoredCompatibility,
} from "../utils/profiles";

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
          Effect.flatMap(({ removed, store }) => {
            const origins = findUnusedOrigins(removed, store.profiles);
            // Chrome rejects this for each origin that the manifest requires,
            // and `<all_urls>` covers all of them. The server is removed in
            // both cases.
            return origins.length === 0
              ? Effect.void
              : // oxlint-disable-next-line architecture/logic-signal -- Background Logic (Rule W): remove unused origins after server removal completes.
                extensionPermissions.removeOrigins(origins).pipe(Effect.ignore);
          }),
        ),
    );
  }
}

function planRemoval(
  store: MemexBackendProfileStore | null,
  profileId: string,
): ServerRemoval {
  const removed = store?.profiles.find(({ id }) => id === profileId);
  const defaultOrigin =
    store?.defaultPublicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN;
  if (
    !store ||
    !removed ||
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
    throw new Error("No fallback backend profile exists");
  }
  return { removed, store: { ...store, profiles, activeProfileId } };
}

function findUnusedOrigins(
  removed: MemexBackendProfile,
  profiles: MemexBackendProfile[],
): string[] {
  const retained = new Set(
    profiles.flatMap(({ discovery }) => discovery.permissionOrigins),
  );
  return removed.discovery.permissionOrigins.filter(
    (origin) => !retained.has(origin),
  );
}
