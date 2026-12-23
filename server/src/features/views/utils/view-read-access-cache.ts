import type {
  ShareViewInput,
  ViewAccessRole,
  ViewScopeV1,
} from "@app/common/features/views/types";
import type { viewRowToEntity } from "../storage/views-storage";
import type { ViewReadAccessCacheFilter } from "../types";

export type ViewAccess = {
  view: ReturnType<typeof viewRowToEntity>;
  executableScope: ViewScopeV1;
  accessRole: ViewAccessRole;
  sharedResourceId?: string;
  accessMode?: ShareViewInput["accessMode"];
};

type CacheIdentity = { viewId: string; userId: string | null };
const cacheTtlMs = 30_000;
const maxCacheEntries = 5_000;

export class ViewReadAccessCache {
  private readonly resolved = new Map<
    string,
    CacheIdentity & { access: ViewAccess; expiresAt: number }
  >();
  private readonly inFlight = new Map<
    string,
    CacheIdentity & { promise: Promise<ViewAccess> }
  >();

  async getOrLoad(
    identity: CacheIdentity,
    load: () => Promise<ViewAccess>,
  ): Promise<ViewAccess> {
    const key = JSON.stringify([identity.userId, identity.viewId]);
    const cached = this.resolved.get(key);
    if (cached) {
      this.resolved.delete(key);
      if (cached.expiresAt > Date.now()) {
        this.resolved.set(key, cached);
        return cached.access;
      }
    }

    const pending = this.inFlight.get(key);
    if (pending) return pending.promise;

    const promise = load();
    this.inFlight.set(key, { ...identity, promise });
    try {
      const access = await promise;
      // An invalidation during the load also detaches it from future reads.
      if (this.inFlight.get(key)?.promise === promise) {
        this.resolved.set(key, {
          ...identity,
          access,
          expiresAt: Date.now() + cacheTtlMs,
        });
        if (this.resolved.size > maxCacheEntries) {
          const oldest = this.resolved.keys().next();
          if (!oldest.done) this.resolved.delete(oldest.value);
        }
      }
      return access;
    } finally {
      if (this.inFlight.get(key)?.promise === promise) {
        this.inFlight.delete(key);
      }
    }
  }

  invalidate({ viewId, userId }: ViewReadAccessCacheFilter = {}): void {
    // PostgreSQL accepts alternate spellings of UUIDs in the original lookup.
    const canonicalId = (id?: string | null) =>
      id?.replace(/[{}-]/g, "").toLowerCase();
    const target = canonicalId(viewId);
    const targetUser = canonicalId(userId);
    for (const entries of [this.resolved, this.inFlight]) {
      for (const [key, entry] of entries) {
        if (
          (target === undefined || target === canonicalId(entry.viewId)) &&
          (userId === undefined || targetUser === canonicalId(entry.userId))
        ) {
          entries.delete(key);
        }
      }
    }
  }
}
