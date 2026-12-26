import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  type MemexInstanceDiscovery,
  type MemexWebRuntimeConfig,
} from "@app/common/features/self-hosting/types";
import type { NativeRuntimeServiceInterface } from "~/features/welcome/services/types";
import type { MobileInstanceStorage } from "../storage/mobile-instance-storage";

export function createMobileInstances<
  Runtime extends NativeRuntimeServiceInterface,
>({
  createNativeRuntimeService,
  storage,
  reloadAppAsync,
}: {
  createNativeRuntimeService: (
    instance?: MemexInstanceDiscovery,
    config?: MemexWebRuntimeConfig,
  ) => Runtime;
  storage: MobileInstanceStorage;
  reloadAppAsync: (reason: string) => Promise<void>;
}) {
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

    let instance = useCache ? await storage.readMobileInstance(origin) : null;
    if (!instance) {
      const { discoverMemexInstance } =
        await import("@app/common/features/self-hosting/utils/discover-instance");
      instance = await discoverMemexInstance(origin);
      await storage.rememberMobileInstance(instance);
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

  /** Switch the running app to this server, or pass null for the deployment default. */
  async function selectMobileInstance(
    publicOrigin: string | null,
  ): Promise<void> {
    const { instance } = await resolveMobileInstance(publicOrigin, false);
    await storage.storeSelectedMobileOrigin(instance.selectedOrigin);
    // Recreate WebViews, background jobs, and auth clients together on the new instance.
    await reloadAppAsync("Memex instance changed");
  }

  return {
    resolveBundledMobileInstance,
    resolveMobileInstance,
    selectMobileInstance,
  };
}
