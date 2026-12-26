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
    const signal = this.signal;
    return runBoundaryEffect(
      signal.aborted
        ? Effect.interrupt
        : this.resolveMobileInstance(selected, true),
      { signal },
    );
  }

  private resolveMobileInstance(selected: string | null, useCache: boolean) {
    const signal = this.signal;
    return Effect.gen({ self: this }, function* () {
      const { runtime, defaultOrigin, origin, usesBundledConfig } =
        yield* Effect.try({
          try: () => this.resolveBundledMobileInstance(selected),
          catch: (error) => error,
        });
      if (usesBundledConfig)
        return { runtime, instance: { defaultOrigin, selectedOrigin: null } };

      const cached = useCache
        ? yield* Effect.promise(() => {
            signal.throwIfAborted();
            return this.deps.storage.readMobileInstance(origin);
          })
        : null;
      const instance = cached ?? (yield* this.discoverInstance(origin));
      const configuredRuntime = yield* Effect.tryPromise({
        try: async (signal) => {
          const { createMemexWebRuntimeConfig } =
            await import("@app/common/features/self-hosting/utils/runtime-config");
          signal.throwIfAborted();
          return this.deps.createNativeRuntimeService(
            instance,
            createMemexWebRuntimeConfig(instance),
          );
        },
        catch: (error) => error,
      });
      return {
        runtime: configuredRuntime,
        instance: {
          defaultOrigin,
          selectedOrigin: origin === defaultOrigin ? null : origin,
        },
      };
    });
  }

  private discoverInstance(origin: string) {
    const { storage, service } = this.deps;
    return service.discover(origin).pipe(
      Effect.tap((instance) =>
        Effect.promise((signal) => {
          signal.throwIfAborted();
          return storage.rememberMobileInstance(instance);
        }),
      ),
    );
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
