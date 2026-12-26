import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  type MemexInstanceDiscovery,
} from "@app/common/features/self-hosting/types";
import type { MemexWebRuntimeConfig } from "@app/common/features/self-hosting/utils/runtime-config";
import type { NativeRuntimeService } from "~/features/welcome/services/native-runtime-service";
import {
  readMobileInstance,
  rememberMobileInstance,
  storeSelectedMobileOrigin,
} from "~/features/core/live/backend-instance-storage";

/** Resolves the server that the app uses, and switches the app to another one. */
export function createMobileInstanceSelection<
  Runtime extends Pick<
    NativeRuntimeService,
    "getNativeMobilePublicOrigin" | "shouldUseProductionBackend"
  >,
>({
  createRuntime,
  reloadApp,
}: {
  createRuntime: (
    instance?: MemexInstanceDiscovery,
    webRuntimeConfig?: MemexWebRuntimeConfig,
  ) => Runtime;
  reloadApp: (reason: string) => Promise<void>;
}) {
  function resolveBundledMobileInstance(selected: string | null) {
    const runtime = createRuntime();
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
      runtime: createRuntime(instance, createMemexWebRuntimeConfig(instance)),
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
    await storeSelectedMobileOrigin(instance.selectedOrigin);
    // Recreate WebViews, background jobs, and auth clients together on the new instance.
    await reloadApp("Memex instance changed");
  }

  return {
    resolveBundledMobileInstance,
    resolveMobileInstance,
    selectMobileInstance,
  };
}
