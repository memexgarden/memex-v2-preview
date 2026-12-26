import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import { attempt } from "~/features/core/utils/attempt";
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

      const grant = userId
        ? yield* views.getActiveGrantForView({ viewId: view.id, userId })
        : null;
      if (grant) {
        return {
          view: viewRowToEntity(view),
          executableScope: view.scope as ViewScopeV1,
          accessRole: grant.role,
        } satisfies ViewAccess;
      }

      // A public view gives every other account what a visitor gets.
      const publicSharedResource = yield* views.getPublicSharedResourceByViewId(
        view.id,
      );
      if (publicSharedResource) {
        return {
          view: viewRowToEntity(view),
          executableScope: view.scope as ViewScopeV1,
          accessRole: "viewer",
          sharedResourceId: publicSharedResource.id,
          accessMode: publicSharedResource.access_mode,
        } satisfies ViewAccess;
      }

      yield* Effect.try({
        try: () => requireUserId(userId),
        catch: (error) => error,
      });
      return yield* Effect.fail(new Error("View access not granted"));
    });
  }

  private readAccess(
    viewId: string,
    userId: string | null,
  ): Effect.Effect<ViewAccess, unknown> {
    const access = this.resolveViewAccessById(userId, viewId);
    // Writes also use the resolver and need fresh access.
    return Effect.suspend(() =>
      this.deps.getInvalidationListener().isHealthy()
        ? attempt(() =>
            readAccessCache.getOrLoad({ viewId, userId }, () =>
              runBoundaryEffect(access),
            ),
          )
        : access,
    );
  }

  /** Whether the account may read the view only because it is public. */
  readsViewAsVisitor(
    viewId: string,
    userId: string | null,
  ): Effect.Effect<boolean, unknown> {
    return this.readAccess(viewId, userId).pipe(
      Effect.map(({ accessMode }) => accessMode === "public"),
    );
  }

  /** For a search of the account's own scope, which leaves out public views. */
  assertViewsAccessible(
    viewIds: string[],
    userId: string | null,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const uniqueViewIds = [...new Set(viewIds)].filter(Boolean);
      const checks = yield* Effect.forEach(
        uniqueViewIds,
        (viewId) => Effect.exit(this.readsViewAsVisitor(viewId, userId)),
        { concurrency: "unbounded" },
      );
      // The first failure in input order is the one that the caller gets.
      for (const check of checks) {
        if (yield* check) {
          return yield* Effect.fail(new Error("View access not granted"));
        }
      }
    });
  }
}
