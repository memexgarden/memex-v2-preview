import { Logic } from "@app/common/features/core/logic/logic";
import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  type MemexInstanceDiscovery,
} from "@app/common/features/self-hosting/types";
import type { MemexWebRuntimeConfig } from "@app/common/features/self-hosting/utils/runtime-config";
import type { NativeRuntimeServiceInterface } from "~/features/welcome/services/types";
import type { InstanceDiscoveryServiceInterface } from "../services/types";
import type { MobileInstanceStorage } from "../storage/mobile-instance-storage";

type SelectionRuntime = Pick<
  NativeRuntimeServiceInterface,
  "getNativeMobilePublicOrigin" | "shouldUseProductionBackend"
>;

interface MobileInstanceSelectionDependencies<
  Runtime extends SelectionRuntime,
> {
  storage: MobileInstanceStorage;
  instanceDiscovery: InstanceDiscoveryServiceInterface;
  createRuntime: (
    instance?: MemexInstanceDiscovery,
    webRuntimeConfig?: MemexWebRuntimeConfig,
  ) => Runtime;
  reloadApp: (reason: string) => Promise<void>;
}

/** Resolves the server that the app uses, and switches the app to another one. */
export class MobileInstanceSelectionBackgroundLogic<
  Runtime extends SelectionRuntime,
> extends Logic<
  MobileInstanceSelectionDependencies<Runtime>,
  Record<string, never>
> {
  constructor(deps: MobileInstanceSelectionDependencies<Runtime>) {
    super({ deps, initialState: {} });
  }

  resolveBundledMobileInstance(selected: string | null) {
    const runtime = this.deps.createRuntime();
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

  async resolveMobileInstance(selected: string | null, useCache: boolean) {
    const { runtime, defaultOrigin, origin, usesBundledConfig } =
      this.resolveBundledMobileInstance(selected);
    if (usesBundledConfig)
      return { runtime, instance: { defaultOrigin, selectedOrigin: null } };

    let instance = useCache
      ? await this.deps.storage.readInstance(origin)
      : null;
    if (!instance) {
      instance = await this.deps.instanceDiscovery.discover(origin);
      await this.deps.storage.rememberInstance(instance);
    }
    const { createMemexWebRuntimeConfig } =
      await import("@app/common/features/self-hosting/utils/runtime-config");
    return {
      runtime: this.deps.createRuntime(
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
  async selectMobileInstance(publicOrigin: string | null): Promise<void> {
    const { instance } = await this.resolveMobileInstance(publicOrigin, false);
    await this.deps.storage.storeSelectedOrigin(instance.selectedOrigin);
    // Recreate WebViews, background jobs, and auth clients together on the new instance.
    await this.deps.reloadApp("Memex instance changed");
  }
}
