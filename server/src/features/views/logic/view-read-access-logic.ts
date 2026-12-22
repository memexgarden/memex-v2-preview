import { Logic } from "@app/common/features/core/logic/logic";
import type { FunctionHandlerDeps } from "~/features/core/handlers/types";
import type {
  ShareViewInput,
  ViewAccessRole,
  ViewScopeV1,
} from "@app/common/features/views/types";
import { viewRowToEntity } from "../storage/views-storage";
import type { ViewsStorageInterface } from "../storage/types";
import {
  ViewReadAccessCache,
  type ViewAccess,
} from "../utils/view-read-access-cache";
import type { ViewReadAccessCacheFilter as CacheFilter } from "../types";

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

export function requireUserId(userId: string | null): string {
  if (!userId) {
    throw new Error("User not authenticated");
  }
  return userId;
}

export function requireViewsStorage(
  views: ViewsStorageInterface | undefined,
): ViewsStorageInterface {
  if (!views) {
    throw new Error("Views storage is not configured");
  }
  return views;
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

  async resolveViewAccessById(
    userId: string | null,
    viewId?: string,
  ): Promise<ViewAccess> {
    if (!viewId) {
      throw new Error("View identifier is required");
    }

    const view = await requireViewsStorage(this.deps.storage.views).getViewById(
      viewId,
    );
    if (!view) {
      throw new Error("View not found");
    }

    if (userId && view.user_id === userId) {
      return {
        view: viewRowToEntity(view),
        executableScope: view.scope as ViewScopeV1,
        accessRole: "owner",
      };
    }

    if (!userId) {
      const publicSharedResource = await requireViewsStorage(
        this.deps.storage.views,
      ).getPublicSharedResourceByViewId(view.id);
      if (publicSharedResource) {
        return {
          view: viewRowToEntity(view),
          executableScope: view.scope as ViewScopeV1,
          accessRole: "viewer",
          sharedResourceId: publicSharedResource.id,
          accessMode: publicSharedResource.access_mode,
        };
      }
    }

    const granteeUserId = requireUserId(userId);
    const grant = await requireViewsStorage(
      this.deps.storage.views,
    ).getActiveGrantForView({
      viewId: view.id,
      userId: granteeUserId,
    });
    if (!grant) {
      throw new Error("View access not granted");
    }

    return {
      view: viewRowToEntity(view),
      executableScope: view.scope as ViewScopeV1,
      accessRole: grant.role,
    };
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
            this.resolveViewAccessById(userId, viewId),
          )
        : this.resolveViewAccessById(userId, viewId),
    );
    await Promise.all(checks).catch(async (error) => {
      // Surface the first failure in input order, as the sequential loop did.
      for (const check of checks) await check;
      throw error;
    });
  }
}
