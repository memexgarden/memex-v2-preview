import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { runBoundaryEffect } from "~/features/core/utils/boundary-effect";
import type {
  ShareViewInput,
  ViewAccessRole,
  ViewScopeV1,
} from "@app/common/features/views/types";
import { viewRowToEntity } from "../storage/views-storage";
import {
  ViewReadAccessCache,
  type ViewAccess,
} from "../utils/view-read-access-cache";
import type { ViewReadAccessCacheFilter as CacheFilter } from "../types";
import { requireUserId, requireViewsStorage } from "../utils/view-helpers";

// The pg listener can call this singleton's invalidate(filter) from any bundle.
const cacheSymbol = Symbol.for("memex.viewReadAccessCache");
const processGlobal = globalThis as typeof globalThis & {
  [cacheSymbol]?: ViewReadAccessCache;
};
const readAccessCache = (processGlobal[cacheSymbol] ??=
  new ViewReadAccessCache());

export function invalidateViewReadAccessCache(filter: CacheFilter): void {
  // oxlint-disable-next-line architecture/removed-names -- backend in-memory read-access cache eviction, not a frontend global plugin reload
  readAccessCache.invalidate(filter);
}

export function clearViewReadAccessCache(): void {
  // oxlint-disable-next-line architecture/removed-names -- backend in-memory read-access cache eviction, not a frontend global plugin reload
  readAccessCache.invalidate();
}

type ViewReadAccessLogicDeps = {
  storage: Pick<FunctionHandlerDeps["storage"], "views">;
  getInvalidationListener: () => { isHealthy: () => boolean };
};

export class ViewReadAccessLogic extends Logic<
  ViewReadAccessLogicDeps,
  Record<string, never>
> {
  constructor(deps: ViewReadAccessLogicDeps) {
    super({ deps, initialState: {} });
  }

  resolveViewAccessById(
    userId: string | null,
    viewId?: string,
  ): Effect.Effect<ViewAccess, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!viewId) {
        return yield* Effect.fail(new Error("View identifier is required"));
      }

      const views = yield* Effect.try({
        try: () => requireViewsStorage(this.deps.storage.views),
        catch: (error) => error,
      });
      const view = yield* views.getViewById(viewId);
      if (!view) {
        return yield* Effect.fail(new Error("View not found"));
      }

      if (userId && view.user_id === userId) {
        return {
          view: viewRowToEntity(view),
          executableScope: view.scope as ViewScopeV1,
          accessRole: "owner",
        } satisfies ViewAccess;
      }

      if (!userId) {
        const publicSharedResource =
          yield* views.getPublicSharedResourceByViewId(view.id);
        if (publicSharedResource) {
          return {
            view: viewRowToEntity(view),
            executableScope: view.scope as ViewScopeV1,
            accessRole: "viewer",
            sharedResourceId: publicSharedResource.id,
            accessMode: publicSharedResource.access_mode,
          } satisfies ViewAccess;
        }
      }

      const granteeUserId = yield* Effect.try({
        try: () => requireUserId(userId),
        catch: (error) => error,
      });
      const grant = yield* views.getActiveGrantForView({
        viewId: view.id,
        userId: granteeUserId,
      });
      if (!grant) {
        return yield* Effect.fail(new Error("View access not granted"));
      }

      return {
        view: viewRowToEntity(view),
        executableScope: view.scope as ViewScopeV1,
        accessRole: grant.role,
      } satisfies ViewAccess;
    });
  }

  async assertViewsAccessible(
    viewIds: string[],
    userId: string | null,
  ): Promise<void> {
    const uniqueViewIds = [...new Set(viewIds)].filter(Boolean);
    const listener = this.deps.getInvalidationListener();
    // Writes also use the resolver and need fresh access.
    const checks = uniqueViewIds.map((viewId) =>
      listener.isHealthy()
        ? readAccessCache.getOrLoad({ viewId, userId: userId ?? null }, () =>
            runBoundaryEffect(this.resolveViewAccessById(userId, viewId)),
          )
        : runBoundaryEffect(this.resolveViewAccessById(userId, viewId)),
    );
    await Promise.all(checks).catch(async (error) => {
      // Surface the first failure in input order, as the sequential loop did.
      for (const check of checks) await check;
      throw error;
    });
  }
}
