import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  type MemexCompatibilityErrorEnvelope,
} from "@app/common/features/self-hosting/types";
import type { LoggerServiceInterface } from "@app/common/features/core/services/types";
import type { ErrorHandlingServiceInterface } from "@/features/error-handling/services/types";
import type { MemexAuthClientServiceInterface } from "@/features/auth/services/types";
import {
  configureExtensionBackendProfiles,
  setupBackendProfileRuntime,
} from "@/features/self-hosting/utils/extension/backend-profiles";
import {
  handleCompatibilityError,
  setupExtensionUpdateCoordinator,
} from "@/features/self-hosting/utils/extension/update-coordinator";
import { AdminUpdateService } from "@/features/self-hosting/services/admin-update-service";
import { BackendProfileHttpService } from "@/features/self-hosting/services/backend-profile-http-service";
import { ChromeExtensionPermissionsService } from "@/features/self-hosting/services/chrome-extension-permissions-service";
import { BackendProfilesBackgroundLogic } from "@/features/self-hosting/logic/backend-profiles-background-logic";
import { BackendProfilesStorage } from "@/features/self-hosting/storage/backend-profiles-storage";
import { ChromeExtensionUpdateService } from "@/features/self-hosting/services/chrome-extension-update-service";

export function setupExtensionBackendProfileConfig(): void {
  const bundledWebAppOrigin = import.meta.env.VITE_MEMEX_WEB_APP_ORIGIN;
  const isLocalWebRuntime = Boolean(import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME);
  const hostedAppOrigin =
    import.meta.env.VITE_MEMEX_PUBLIC_ORIGIN?.trim() ||
    HOSTED_MEMEX_PUBLIC_ORIGIN;
  const hostedWebAppOrigin =
    (isLocalWebRuntime && bundledWebAppOrigin?.trim()) || hostedAppOrigin;
  configureExtensionBackendProfiles({
    hostedAppOrigin,
    hostedWebAppOrigin,
    bundledWebAppOrigin,
    isLocalWebRuntime,
  });
}

export function setupExtensionBackendProfileBackground({
  profileId,
  auth,
  logger,
  getPairingAuth,
  webExtAPIs,
  wakeEvents,
  errorHandling,
}: Pick<
  Parameters<typeof setupBackendProfileRuntime>[0],
  "getPairingAuth" | "wakeEvents"
> & {
  /** The server that this background runs on until its reload. */
  profileId: string;
  auth: MemexAuthClientServiceInterface;
  logger: LoggerServiceInterface;
  webExtAPIs: typeof chrome;
  errorHandling: Pick<ErrorHandlingServiceInterface, "captureError">;
}) {
  const adminUpdate = new AdminUpdateService();
  const extensionUpdate = new ChromeExtensionUpdateService({
    webExtAPIs,
    updateAvailable: wakeEvents.updateAvailable,
  });
  const backendProfiles = new BackendProfilesBackgroundLogic({
    storage: {
      backendProfiles: new BackendProfilesStorage({
        storage: webExtAPIs.storage.local,
        locks: navigator.locks,
      }),
    },
    services: {
      extensionPermissions: new ChromeExtensionPermissionsService({
        permissions: webExtAPIs.permissions,
      }),
    },
  });
  const { checkCompatibility } = setupBackendProfileRuntime({
    wakeEvents,
    auth,
    logger,
    getPairingAuth,
    adminUpdate,
    extensionUpdate,
    backendProfiles,
    backendProfileHttp: new BackendProfileHttpService(),
  });
  setupExtensionUpdateCoordinator({
    checkCompatibility,
    extensionUpdate,
    errorHandling,
  });
  return {
    adminUpdate,
    onCompatibilityError: (envelope: MemexCompatibilityErrorEnvelope) =>
      handleCompatibilityError({
        envelope,
        profileId,
        backendProfiles,
        extensionUpdate,
      }),
  };
}
