import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import type { MobileInstanceBackgroundRemoteInterface } from "~/features/welcome/logic/types";
import type { MobileInstanceServiceInterface } from "../services/types";
import { normalizeMemexPublicOrigin } from "@app/common/features/core/utils/public-endpoints";
import {
  HOSTED_MEMEX_PUBLIC_ORIGIN,
  type MemexInstanceDiscovery,
  type MemexWebRuntimeConfig,
} from "@app/common/features/self-hosting/types";
import type { NativeRuntimeServiceInterface } from "~/features/welcome/services/types";
import type { MobileInstanceStorage } from "../storage/mobile-instance-storage";

interface InstanceSetupDependencies<Runtime> {
  createNativeRuntimeService: (
    instance?: MemexInstanceDiscovery,
    config?: MemexWebRuntimeConfig,
  ) => Runtime;
  storage: MobileInstanceStorage;
  service: MobileInstanceServiceInterface;
}

export class InstanceSetupBackgroundLogic<
  Runtime extends NativeRuntimeServiceInterface,
> extends Logic<InstanceSetupDependencies<Runtime>, Record<string, never>> {
  readonly remoteInterface: Pick<
    MobileInstanceBackgroundRemoteInterface,
    "selectInstance"
  > = {
    selectInstance: (origin) => runBoundaryEffect(this.selectInstance(origin)),
  };

  constructor(deps: InstanceSetupDependencies<Runtime>) {
    super({ deps, initialState: {} });
  }

  resolveBundledMobileInstance(selected: string | null) {
    const runtime = this.deps.createNativeRuntimeService();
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

  resolveStartupInstance(selected: string | null) {
    return runBoundaryEffect(this.resolveMobileInstance(selected, true), {
      signal: this.signal,
    });
  }

  private resolveMobileInstance(selected: string | null, useCache: boolean) {
    return Effect.gen({ self: this }, function* () {
      const { runtime, defaultOrigin, origin, usesBundledConfig } =
        this.resolveBundledMobileInstance(selected);
      if (usesBundledConfig)
        return { runtime, instance: { defaultOrigin, selectedOrigin: null } };

      // Setup belongs to the app, so closing the recovery screen cannot cancel it.
      const signal = this.signal;
      const { storage, service, createNativeRuntimeService } = this.deps;
      const cached = useCache
        ? yield* Effect.promise(() => storage.readMobileInstance(origin))
        : null;
      signal.throwIfAborted();
      const instance = cached ?? (yield* service.discover(origin));
      if (!cached) {
        signal.throwIfAborted();
        yield* Effect.promise(() => storage.rememberMobileInstance(instance));
      }
      const { createMemexWebRuntimeConfig } = yield* Effect.promise(
        () => import("@app/common/features/self-hosting/utils/runtime-config"),
      );
      signal.throwIfAborted();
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
    });
  }

  private selectInstance(publicOrigin: string | null) {
    return Effect.gen({ self: this }, function* () {
      const reload = this.deps.service.reload();
      const { instance } = yield* this.resolveMobileInstance(
        publicOrigin,
        false,
      );
      yield* Effect.promise(() =>
        this.deps.storage.storeSelectedMobileOrigin(instance.selectedOrigin),
      );
      // Recreate WebViews, background jobs and auth clients together on the new instance.
      yield* reload;
    }).pipe(Effect.uninterruptible);
  }
}
