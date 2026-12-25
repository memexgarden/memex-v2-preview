import { Effect } from "effect";
import { MEMEX_MIN_SERVER_VERSION } from "@app/common/features/self-hosting/utils/min-server-version";
import { compareMemexVersions } from "@app/common/features/self-hosting/utils/version";
import {
  memexStoredCompatibilitySchema,
  type MemexStoredCompatibility,
} from "./profiles";
import type { BackendProfilesBackgroundLogic } from "../logic/backend-profiles-background-logic";
import type { BackendProfileHttpServiceInterface } from "../services/types";
import { SERVER_NOT_IN_LIST } from "./server-error";
import { loadBackendProfileStore } from "./extension/backend-profile-store";

/** Asks the server of a profile, by default the active one, and keeps its answer. */
export function checkProfileCompatibility({
  backendProfileHttp,
  backendProfiles,
  profileId,
}: {
  backendProfileHttp: Pick<
    BackendProfileHttpServiceInterface,
    "getCompatibility"
  >;
  backendProfiles: Pick<BackendProfilesBackgroundLogic, "storeCompatibility">;
  profileId?: string;
}): Effect.Effect<MemexStoredCompatibility, unknown> {
  return Effect.gen(function* () {
    const store = yield* loadBackendProfileStore();
    const id = profileId || store.activeProfileId;
    const profile = store.profiles.find((entry) => entry.id === id);
    if (!profile) {
      return yield* Effect.fail(new Error(SERVER_NOT_IN_LIST));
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

    const answer = yield* backendProfileHttp.getCompatibility({
      publicOrigin: profile.discovery.publicOrigin,
      extensionVersion,
      instanceId: profile.discovery.instanceId,
    });
    const compatibility = yield* Effect.try({
      try: () => readCompatibility(profile.id, extensionVersion, answer),
      catch: (error) => error,
    });
    yield* backendProfiles.storeCompatibility(compatibility);
    return compatibility;
  });
}

function readCompatibility(
  profileId: string,
  extensionVersion: string,
  parsed: Effect.Success<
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
