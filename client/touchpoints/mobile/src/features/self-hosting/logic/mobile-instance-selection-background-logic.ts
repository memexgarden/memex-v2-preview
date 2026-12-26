import { Effect } from "effect";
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

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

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

  resolveMobileInstance(selected: string | null, useCache: boolean) {
    const { storage, instanceDiscovery, createRuntime } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const { runtime, defaultOrigin, origin, usesBundledConfig } =
        yield* Effect.try({
          try: () => this.resolveBundledMobileInstance(selected),
          catch: (error) => error,
        });
      if (usesBundledConfig)
        return { runtime, instance: { defaultOrigin, selectedOrigin: null } };

      let instance = useCache
        ? yield* attempt(() => storage.readInstance(origin))
        : null;
      if (!instance) {
        const discovered = yield* instanceDiscovery.discover(origin);
        yield* attempt(() => storage.rememberInstance(discovered));
        instance = discovered;
      }
      const { createMemexWebRuntimeConfig } = yield* attempt(
        () => import("@app/common/features/self-hosting/utils/runtime-config"),
      );
      return {
        runtime: createRuntime(instance, createMemexWebRuntimeConfig(instance)),
        instance: {
          defaultOrigin,
          selectedOrigin: origin === defaultOrigin ? null : origin,
        },
      };
    });
  }

  /** Switch the running app to this server, or pass null for the deployment default. */
  selectMobileInstance(publicOrigin: string | null) {
    const { storage, reloadApp } = this.deps;
    return this.resolveMobileInstance(publicOrigin, false).pipe(
      Effect.flatMap(({ instance }) =>
        attempt(() => storage.storeSelectedOrigin(instance.selectedOrigin)),
      ),
      // Recreate WebViews, background jobs, and auth clients together on the new instance.
      Effect.flatMap(() => attempt(() => reloadApp("Memex instance changed"))),
    );
  }
}
