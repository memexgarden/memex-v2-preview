import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import type { ExtensionPermissionsServiceInterface } from "../services/types";
import type { BackendProfilesStorage } from "../storage/backend-profiles-storage";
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

/** Removes servers of the extension and keeps what they answered. */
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
    const { backendProfiles } = this.deps.storage;
    return backendProfiles.withCompatibilityLock(
      Effect.gen(function* () {
        const profiles = (yield* backendProfiles.getServers())?.profiles ?? [];
        if (!profiles.some(({ id }) => id === compatibility.profileId)) return;
        yield* backendProfiles.setCompatibility({
          ...(yield* backendProfiles.getCompatibility()),
          [compatibility.profileId]: compatibility,
        });
      }),
    );
  }

  removeServer(profileId: string): Effect.Effect<void, unknown> {
    const { backendProfiles } = this.deps.storage;
    return backendProfiles.withServersLock(
      Effect.gen({ self: this }, function* () {
        const { target, servers } = yield* this.planRemoval(profileId);
        // Without its session the background signs in again through the sign-in
        // link of the browser, so nothing may write the session until the reload.
        const releaseSession = yield* backendProfiles.holdSession(
          target.authStorageKey,
        );
        // The session goes first. If the save then fails, the server stays in
        // the list and a second removal ends the work. The other order can keep
        // a session that comes back when the user adds the server again.
        yield* backendProfiles.removeSession(target.authStorageKey).pipe(
          Effect.andThen(this.saveRemainingServers(servers)),
          Effect.tapError(() => Effect.sync(releaseSession)),
        );
        yield* this.releaseUnusedOrigins(target, servers.profiles);
      }),
    );
  }

  private planRemoval(
    profileId: string,
  ): Effect.Effect<
    { target: MemexBackendProfile; servers: MemexBackendProfileStore },
    unknown
  > {
    return Effect.gen({ self: this }, function* () {
      const store = yield* this.deps.storage.backendProfiles.getServers();
      const target = store?.profiles.find(({ id }) => id === profileId);
      const defaultOrigin =
        store?.defaultPublicOrigin || HOSTED_MEMEX_PUBLIC_ORIGIN;
      if (
        !store ||
        !target ||
        target.kind === "hosted" ||
        target.discovery.publicOrigin === defaultOrigin
      ) {
        return yield* Effect.fail(
          new Error("The default Memex server cannot be removed"),
        );
      }
      const profiles = store.profiles.filter(({ id }) => id !== profileId);
      const activeProfileId =
        store.activeProfileId === profileId
          ? profiles.find(
              ({ discovery }) => discovery.publicOrigin === defaultOrigin,
            )?.id
          : store.activeProfileId;
      if (!activeProfileId) {
        return yield* Effect.fail(
          new Error("No fallback backend profile exists"),
        );
      }
      return { target, servers: { ...store, profiles, activeProfileId } };
    });
  }

  private saveRemainingServers(
    servers: MemexBackendProfileStore,
  ): Effect.Effect<void, unknown> {
    const { backendProfiles } = this.deps.storage;
    return backendProfiles.withCompatibilityLock(
      Effect.gen(function* () {
        yield* backendProfiles.setServersAndCompatibility({
          servers,
          compatibility: keepCompatibilityOfServers(
            yield* backendProfiles.getCompatibility(),
            servers.profiles,
          ),
        });
      }),
    );
  }

  /**
   * Chrome rejects this for each origin that the manifest requires, and
   * `<all_urls>` covers all of them. The server is removed in both cases.
   */
  private releaseUnusedOrigins(
    removed: MemexBackendProfile,
    profiles: MemexBackendProfile[],
  ): Effect.Effect<void> {
    const retained = new Set(
      profiles.flatMap((profile) => profile.discovery.permissionOrigins),
    );
    const origins = removed.discovery.permissionOrigins.filter(
      (origin) => !retained.has(origin),
    );
    if (origins.length === 0) return Effect.void;
    return this.deps.services.extensionPermissions
      .removeOrigins(origins)
      .pipe(Effect.ignore);
  }
}
