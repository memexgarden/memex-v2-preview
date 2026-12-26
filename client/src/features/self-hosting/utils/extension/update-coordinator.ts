import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { MemexCompatibilityErrorEnvelope } from "@app/common/features/self-hosting/types";
import {
  memexStoredCompatibilitySchema,
  type MemexStoredCompatibility,
} from "@/features/self-hosting/utils/profiles";
import { applyActiveProfileCompatibility } from "./backend-profiles";
import { MEMEX_BLOCKED_UPDATE_STORAGE_KEY } from "./compatibility-signal";
import type { ExtensionUpdateServiceInterface } from "../../services/types";
import { attempt } from "../attempt";
import { readExtensionStorage } from "../extension-storage";
import type { BackendProfilesBackgroundLogic } from "../../logic/backend-profiles-background-logic";

const COMPATIBILITY_ALARM = "memex-self-hosting:compatibility-check";

/**
 * Stores the refusal for the server that sent it. The active server can already
 * be another one: a change of servers is stored before the extension reloads.
 */
export function handleCompatibilityError({
  envelope,
  profileId,
  backendProfiles,
  extensionUpdate,
}: {
  envelope: MemexCompatibilityErrorEnvelope;
  /** The server that this background runs on until its reload. */
  profileId: string;
  backendProfiles: Pick<BackendProfilesBackgroundLogic, "storeCompatibility">;
  extensionUpdate: ExtensionUpdateServiceInterface;
}): Promise<void> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const compatibility = yield* Effect.try({
        try: () =>
          memexStoredCompatibilitySchema.parse({
            profileId,
            status: envelope.errorCode,
            blocked: envelope.blocked,
            componentToUpdate: envelope.componentToUpdate,
            message: envelope.message,
            serverVersion: envelope.serverVersion,
            extensionVersion: extensionUpdate.getExtensionVersion(),
            checkedAt: Date.now(),
            ...(envelope.helpUrl ? { helpUrl: envelope.helpUrl } : {}),
          }),
        catch: (error) => error,
      });
      yield* backendProfiles.storeCompatibility(compatibility);
      yield* applyActiveProfileCompatibility({
        compatibility,
        extensionUpdate,
      });
    }),
  );
}

export function setupExtensionUpdateCoordinator({
  checkCompatibility,
  extensionUpdate,
  errorHandling,
}: {
  checkCompatibility: () => Effect.Effect<MemexStoredCompatibility, unknown>;
  extensionUpdate: ExtensionUpdateServiceInterface;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
}): void {
  const captureError = (error: unknown) =>
    errorHandling.captureError(error, {
      context: "self-hosting:compatibility-check",
      errorClass: "yellow",
    });
  const run = (work: Effect.Effect<void, unknown>) =>
    void runBoundaryEffect(work).catch(captureError);
  const checkAndSignalCompatibility = () =>
    checkCompatibility().pipe(
      Effect.flatMap((compatibility) =>
        applyActiveProfileCompatibility({ compatibility, extensionUpdate }),
      ),
      Effect.catch((error) => {
        captureError(error);
        return attempt(() =>
          extensionUpdate.setTitle(
            "Memex could not check server compatibility.",
          ),
        );
      }),
    );
  const installBlockedUpdate = () =>
    Effect.gen(function* () {
      const isBlocked = yield* readExtensionStorage(
        MEMEX_BLOCKED_UPDATE_STORAGE_KEY,
      );
      if (isBlocked !== true) return;
      yield* attempt(() =>
        chrome.storage.local.remove(MEMEX_BLOCKED_UPDATE_STORAGE_KEY),
      ).pipe(Effect.ensuring(Effect.sync(() => extensionUpdate.reload())));
    });
  run(
    attempt(() =>
      extensionUpdate.createAlarm({
        name: COMPATIBILITY_ALARM,
        delayInMinutes: 1,
        periodInMinutes: 60,
      }),
    ),
  );
  extensionUpdate.onAlarm((name) => {
    if (name === COMPATIBILITY_ALARM) run(checkAndSignalCompatibility());
  });
  extensionUpdate.onUpdateAvailable(() => run(installBlockedUpdate()));
  run(checkAndSignalCompatibility());
}
