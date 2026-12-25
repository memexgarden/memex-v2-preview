/** The stored servers of the extension, with the default server of the build. */
import { Effect } from "effect";
import {
  MEMEX_BACKEND_PROFILE_STORAGE_KEY,
  createMemexBackendProfile,
  memexBackendProfileStoreSchema,
  type MemexBackendProfile,
  type MemexBackendProfileStore,
} from "@/features/self-hosting/utils/profiles";
import { resolveMemexPublicEndpoints } from "@app/common/features/core/utils/public-endpoints";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import { getPublishableKey } from "@/features/core/utils/api-url";
import { discoverMemexInstance } from "@app/common/features/self-hosting/utils/discover-instance";
import { cacheConfiguredOrigins } from "./configured-external-origins";
import { attempt } from "../attempt";
import { readExtensionStorage, withStorageLock } from "../extension-storage";
import { createHostedDiscovery } from "../hosted-discovery";

type BackendProfileConfig = {
  hostedAppOrigin: string;
  hostedWebAppOrigin: string;
  bundledWebAppOrigin: string | undefined;
  isLocalWebRuntime: boolean;
};

let config: BackendProfileConfig;

export function configureExtensionBackendProfiles(
  value: BackendProfileConfig,
): void {
  config = value;
}

export const withBackendProfileStoreLock = <A>(
  work: Effect.Effect<A, unknown>,
) => withStorageLock(MEMEX_BACKEND_PROFILE_STORAGE_KEY, work);

export const getDefaultOrigin = () =>
  resolveMemexPublicEndpoints(config.hostedAppOrigin).publicOrigin;

function createDefaultProfile(
  defaultOrigin: string,
): Effect.Effect<MemexBackendProfile, unknown> {
  if (
    defaultOrigin !== HOSTED_MEMEX_PUBLIC_ORIGIN &&
    !config.isLocalWebRuntime
  ) {
    return attempt(async () =>
      createMemexBackendProfile({
        discovery: await discoverMemexInstance(defaultOrigin),
        kind: "self-hosted",
      }),
    );
  }
  return Effect.try({
    try: () =>
      createMemexBackendProfile({
        discovery: createHostedDiscovery({
          hostedAppOrigin: config.hostedAppOrigin,
          hostedWebAppOrigin: config.hostedWebAppOrigin,
          extensionVersion: chrome.runtime.getManifest().version,
          publishableKey: getPublishableKey(),
        }),
        kind: "hosted",
      }),
    catch: (error) => error,
  });
}

/**
 * The stored servers with the default server of this build. `isStored` is
 * false while the storage does not have this default yet. A custom default
 * then answers a request first, unless the caller gives its profile.
 */
export function readBackendProfileStore(
  knownDefault?: MemexBackendProfile,
): Effect.Effect<
  { store: MemexBackendProfileStore; isStored: boolean },
  unknown
> {
  return Effect.gen(function* () {
    const parsed = memexBackendProfileStoreSchema.safeParse(
      yield* readExtensionStorage(MEMEX_BACKEND_PROFILE_STORAGE_KEY),
    );
    const store = parsed.success ? parsed.data : undefined;
    const defaultOrigin = getDefaultOrigin();
    const previousDefault =
      store?.defaultPublicOrigin ?? HOSTED_MEMEX_PUBLIC_ORIGIN;
    if (store && previousDefault === defaultOrigin) {
      cacheConfiguredOrigins(store, config.bundledWebAppOrigin);
      return { store, isStored: true };
    }

    const profiles = store?.profiles ?? [];
    const profile =
      profiles.find(
        (entry) => entry.discovery.publicOrigin === defaultOrigin,
      ) ??
      knownDefault ??
      (yield* createDefaultProfile(defaultOrigin));
    const active = profiles.find(
      (entry) => entry.id === store?.activeProfileId,
    );
    const next: MemexBackendProfileStore = {
      schemaVersion: 1,
      defaultPublicOrigin: defaultOrigin,
      profiles: [
        ...profiles.filter((entry) => entry.id !== profile.id),
        profile,
      ],
      activeProfileId:
        active && active.discovery.publicOrigin !== previousDefault
          ? active.id
          : profile.id,
    };
    cacheConfiguredOrigins(next, config.bundledWebAppOrigin);
    return { store: next, isStored: false };
  });
}

export const loadBackendProfileStore = () =>
  readBackendProfileStore().pipe(Effect.map(({ store }) => store));

/** Writes the other items in the same step, so that all of them change or none. */
export function saveBackendProfileStore(
  store: MemexBackendProfileStore,
  otherItems: Record<string, unknown> = {},
): Effect.Effect<void, unknown> {
  return Effect.try({
    try: () => memexBackendProfileStoreSchema.parse(store),
    catch: (error) => error,
  }).pipe(
    Effect.flatMap((value) =>
      attempt(() =>
        chrome.storage.local.set({
          ...otherItems,
          [MEMEX_BACKEND_PROFILE_STORAGE_KEY]: value,
        }),
      ),
    ),
  );
}
