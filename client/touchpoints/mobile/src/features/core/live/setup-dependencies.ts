import type { AppDependencies, MobileInstanceBoot } from "../types";
import { reloadAppAsync } from "expo";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { setupBackgrounds } from "~/features/core/live/setup-backgrounds";
import {
  createNativeRuntimeService,
  setupServices,
} from "~/features/core/live/setup-services";
import { createNativeAuthSessionStorageScope } from "~/features/auth/storage/native-auth-session-storage";
import {
  preloadMobileStorage,
  preloadMobileStorageSync,
  setupMobileInstanceStorage,
  setupStorage,
} from "~/features/core/live/setup-storage";
import type { NativeHostInstance } from "@app/common/features/ui-environment/types";
import { InstanceDiscoveryService } from "~/features/self-hosting/services/instance-discovery-service";
import { MobileInstanceSelectionBackgroundLogic } from "~/features/self-hosting/logic/mobile-instance-selection-background-logic";
import { MobileInstanceBackgroundLogic } from "~/features/welcome/logic/mobile-instance-background-logic";

const instanceSelection = new MobileInstanceSelectionBackgroundLogic({
  storage: setupMobileInstanceStorage(),
  instanceDiscovery: new InstanceDiscoveryService(),
  createRuntime: createNativeRuntimeService,
  reloadApp: reloadAppAsync,
});
const selectInstance = (publicOrigin: string | null) =>
  runBoundaryEffect(instanceSelection.selectMobileInstance(publicOrigin));

/** Sets up without awaiting when boot keys are in MMKV and the bundled instance config applies; otherwise null. */
export function setupDependenciesForInstanceSync(): AppDependencies | null {
  const startup = preloadMobileStorageSync();
  if (!startup || startup.selectedOrigin !== null) return null;
  const { runtime, defaultOrigin, usesBundledConfig } =
    instanceSelection.resolveBundledMobileInstance(null);
  return usesBundledConfig
    ? setupDependencies(runtime, startup, {
        defaultOrigin,
        selectedOrigin: null,
      })
    : null;
}

/** A failed setup returns recovery data if the default runtime and its services can start. */
export async function setupDependenciesForInstance(): Promise<MobileInstanceBoot> {
  let startup: Awaited<ReturnType<typeof preloadMobileStorage>> | undefined;
  try {
    startup = await preloadMobileStorage();
    const { runtime, instance } = await runBoundaryEffect(
      instanceSelection.resolveMobileInstance(startup.selectedOrigin, true),
    );
    return {
      status: "ready",
      dependencies: setupDependencies(runtime, startup, instance),
    };
  } catch (error) {
    // Report through the default deployment: the failed instance may be what broke.
    const runtime = createNativeRuntimeService();
    const services = setupServices(runtime);
    services.errorHandling.captureError(error, {
      context: "Mobile instance setup failed at startup",
      errorClass: "red",
    });
    const instance: NativeHostInstance = {
      defaultOrigin: runtime.getNativeMobilePublicOrigin(),
      selectedOrigin: startup?.selectedOrigin ?? null,
    };
    return {
      status: "failed",
      errorMessage: error instanceof Error ? error.message : String(error),
      instance,
      preloadedTheme: startup?.preloadedTheme,
      services,
      mobileInstance: new MobileInstanceBackgroundLogic({
        ...instance,
        selectInstance,
      }).remoteInterface,
    };
  }
}

function setupDependencies(
  nativeRuntime = createNativeRuntimeService(),
  startup?: Awaited<ReturnType<typeof preloadMobileStorage>>,
  instance?: NativeHostInstance,
): AppDependencies {
  const storage = setupStorage({
    asyncStorage: startup?.asyncStorage,
    nativeAuthSession: {
      storageScope: createNativeAuthSessionStorageScope({
        dashboardUrl: nativeRuntime.getMobileWebAppUrl("/dashboard"),
        backendOrigin: nativeRuntime.getNativeMobilePublicOrigin(),
        usesProductionBackend: nativeRuntime.shouldUseProductionBackend(),
      }),
    },
  });
  const services = setupServices(nativeRuntime);
  if (startup?.bootKvError && !nativeRuntime.isExpoGoApp()) {
    services.errorHandling.captureError(startup.bootKvError, {
      context: "Boot storage MMKV is unavailable, using AsyncStorage",
      errorClass: "yellow",
    });
  }

  return {
    background: setupBackgrounds(
      services,
      storage,
      instance && { ...instance, selectInstance },
    ),
    services,
    preloadedTheme: startup?.preloadedTheme,
  };
}
