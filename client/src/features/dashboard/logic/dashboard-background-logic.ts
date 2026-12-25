import { Effect, Semaphore } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  BackgroundModuleDeps,
  BackgroundModuleRemoteInterface,
} from "@/features/core/live/background-worker/common";
import {
  getDashboardStateCacheForAccount,
  mergeDashboardStateCachePatch,
  type DashboardStateCachePatch,
} from "../utils/state-cache";
import type { SearchBackgroundContentInput } from "@/features/search/logic/types";
import type { DashboardStorage } from "../storage/dashboard-storage";
import type {
  DashboardBackgroundEvent,
  DashboardBackgroundRemoteInterface,
} from "./types";

const call = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

export interface DashboardBackgroundState {}

type DashboardBackgroundDeps = BackgroundModuleDeps & {
  dashboardStorage: DashboardStorage;
};

export class DashboardBackgroundLogic extends LogicWithRPC<
  DashboardBackgroundDeps,
  DashboardBackgroundState,
  DashboardBackgroundEvent,
  DashboardBackgroundRemoteInterface &
    BackgroundModuleRemoteInterface<DashboardBackgroundEvent>
> {
  private readonly bootSearchWrites = Semaphore.makeUnsafe(1);
  private readonly stateCacheWrites = Semaphore.makeUnsafe(1);

  constructor(deps: DashboardBackgroundDeps) {
    super({ deps, initialState: {} });
  }

  remoteInterface = this.createRemoteInterface({
    persistStateCachePatch: this.persistStateCachePatch,
    persistBootSearchParams: this.persistBootSearchParams,
    getPersistedValue: this.getPersistedValue,
    setPersistedValue: this.setPersistedValue,
    removePersistedValue: this.removePersistedValue,
    events: this.events,
  });

  protected async onInitialize(): Promise<void> {}

  /**
   * Saves the patch for the account of this device. The search of another
   * account does not stay in the stored cache.
   */
  persistStateCachePatch(patch: DashboardStateCachePatch): Promise<void> {
    const { dashboardStorage, services } = this.deps;
    const save = Effect.gen(function* () {
      const user = yield* call(() => services.auth.getCurrentUser());
      const userId = user?.uid;
      yield* dashboardStorage.updateStateCache((stored) => ({
        ...mergeDashboardStateCachePatch(
          getDashboardStateCacheForAccount(stored, userId),
          patch,
        ),
        ...(userId && { userId }),
      }));
    });
    // The account read must not change the order of the patches.
    return runBoundaryEffect(this.stateCacheWrites.withPermit(save));
  }

  persistBootSearchParams(
    params: SearchBackgroundContentInput | null,
  ): Promise<void> {
    // Writes run in call order so the record always holds the last request.
    return runBoundaryEffect(
      this.bootSearchWrites.withPermit(this.writeBootSearchParams(params)),
    );
  }

  private writeBootSearchParams(
    params: SearchBackgroundContentInput | null,
  ): Effect.Effect<void, unknown> {
    const { dashboardStorage, services } = this.deps;
    return Effect.gen(function* () {
      const user =
        params == null
          ? null
          : yield* call(() => services.auth.getCurrentUser());
      // Without a signed-in user the boot script has no session to send the
      // request with, so nothing is kept.
      yield* call(() =>
        dashboardStorage.writeBootSearchRecord(
          params == null || user == null
            ? null
            : { version: 1, userId: user.uid, params },
        ),
      );
    });
  }

  getPersistedValue(key: string): Promise<unknown> {
    return this.deps.dashboardStorage.getItem(key);
  }

  setPersistedValue(key: string, value: unknown): Promise<void> {
    return this.deps.dashboardStorage.setItem(key, value);
  }

  removePersistedValue(key: string): Promise<void> {
    return this.deps.dashboardStorage.removeItem(key);
  }
}
