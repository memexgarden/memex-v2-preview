import { Effect, Fiber, Semaphore } from "effect";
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

  /** The search of another account does not stay in the stored cache. */
  persistStateCachePatch(
    patch: DashboardStateCachePatch,
    pageUserId: string | undefined,
  ): Promise<void> {
    return this.saveForPage(this.stateCacheWrites, pageUserId, (userId) =>
      this.deps.dashboardStorage.updateStateCache((stored) => ({
        ...mergeDashboardStateCachePatch(
          getDashboardStateCacheForAccount(stored, userId),
          patch,
        ),
        ...(userId && { userId }),
      })),
    );
  }

  persistBootSearchParams(
    params: SearchBackgroundContentInput | null,
    pageUserId: string | undefined,
  ): Promise<void> {
    return this.saveForPage(this.bootSearchWrites, pageUserId, (userId) =>
      // Without a signed-in user the boot script has no session to send the
      // request with, so nothing is kept.
      call(() =>
        this.deps.dashboardStorage.writeBootSearchRecord(
          params == null || userId == null
            ? null
            : { version: 1, userId, params },
        ),
      ),
    );
  }

  /**
   * Runs the writes in the order of the calls, so the storage holds the last
   * one. The account is the one of the call: another account can sign in during
   * the wait, and the write is then dropped.
   */
  private saveForPage(
    writes: Semaphore.Semaphore,
    pageUserId: string | undefined,
    write: (userId: string | undefined) => Effect.Effect<void, unknown>,
  ): Promise<void> {
    const readUserId = call(() =>
      this.deps.services.auth.getCurrentUser(),
    ).pipe(Effect.map((user) => user?.uid));
    return runBoundaryEffect(
      Effect.gen(function* () {
        // A page that still loads its account does not know it yet.
        const owner = yield* Effect.forkChild(
          pageUserId ? Effect.succeed(pageUserId) : readUserId,
          { startImmediately: true },
        );
        const save = Effect.gen(function* () {
          const ownerId = yield* Fiber.join(owner);
          if ((yield* readUserId) === ownerId) yield* write(ownerId);
        });
        yield* writes.withPermit(save);
      }),
    );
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
