import type { AppDependencies, MobileInstanceBoot } from "../types";
import { reloadAppAsync } from "expo";
import { setupBackgrounds } from "~/features/core/live/setup-backgrounds";
import {
  createNativeRuntimeService,
  setupServices,
} from "~/features/core/live/setup-services";
import { createNativeAuthSessionStorageScope } from "~/features/auth/storage/native-auth-session-storage";
import {
  preloadMobileStorage,
  preloadMobileStorageSync,
  setupStorage,
} from "~/features/core/live/setup-storage";
import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import { HOSTED_MEMEX_PUBLIC_ORIGIN } from "@app/common/features/self-hosting/types";
import type { NativeHostInstance } from "@app/common/features/ui-environment/types";
import {
  readMobileInstance,
  rememberMobileInstance,
  storeSelectedMobileOrigin,
} from "~/features/core/live/backend-instance-storage";
import { MobileInstanceBackgroundLogic } from "~/features/welcome/logic/mobile-instance-background-logic";

function resolveBundledMobileInstance(selected: string | null) {
  const runtime = createNativeRuntimeService();
  const defaultOrigin = runtime.getNativeMobilePublicOrigin();
  const origin =
    selected == null ? defaultOrigin : normalizeMemexPublicOrigin(selected);
  const usesBundledConfig =
    origin === defaultOrigin &&
    (origin === HOSTED_MEMEX_PUBLIC_ORIGIN ||
      (!runtime.shouldUseProductionBackend() &&
        new URL(origin).protocol === "http:"));
  return { runtime, defaultOrigin, origin, usesBundledConfig };
}

async function resolveMobileInstance(
  selected: string | null,
  useCache: boolean,
) {
  const { runtime, defaultOrigin, origin, usesBundledConfig } =
    resolveBundledMobileInstance(selected);
  if (usesBundledConfig)
    return { runtime, instance: { defaultOrigin, selectedOrigin: null } };

  let instance = useCache ? await readMobileInstance(origin) : null;
  if (!instance) {
    const { discoverMemexInstance } =
      await import("@app/common/features/self-hosting/utils/discover-instance");
    instance = await discoverMemexInstance(origin);
    await rememberMobileInstance(instance);
  }
  const { createMemexWebRuntimeConfig } =
    await import("@app/common/features/self-hosting/utils/runtime-config");
  return {
    runtime: createNativeRuntimeService(
      instance,
      createMemexWebRuntimeConfig(instance),
    ),
    instance: {
      defaultOrigin,
      selectedOrigin: origin === defaultOrigin ? null : origin,
    },
  };
}

/** Sets up without awaiting when boot keys are in MMKV and the bundled instance config applies; otherwise null. */
export function setupDependenciesForInstanceSync(): AppDependencies | null {
  const startup = preloadMobileStorageSync();
  if (!startup || startup.selectedOrigin !== null) return null;
  const { runtime, defaultOrigin, usesBundledConfig } =
    resolveBundledMobileInstance(null);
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
    const { runtime, instance } = await resolveMobileInstance(
      startup.selectedOrigin,
      true,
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
        selectInstance: selectMobileInstance,
      }).remoteInterface,
    };
  }
}

/** Switch the running app to this server, or pass null for the deployment default. */
export async function selectMobileInstance(
  publicOrigin: string | null,
): Promise<void> {
  const { instance } = await resolveMobileInstance(publicOrigin, false);
  await storeSelectedMobileOrigin(instance.selectedOrigin);
  // Recreate WebViews, background jobs, and auth clients together on the new instance.
  await reloadAppAsync("Memex instance changed");
}

export function setupDependencies(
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
      instance && { ...instance, selectInstance: selectMobileInstance },
    ),
    services,
    preloadedTheme: startup?.preloadedTheme,
  };
}
