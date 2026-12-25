import { Effect } from "effect";
import { requestAuthSessionLock } from "@/features/core/utils/auth-session-lock";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";
import { attempt } from "../utils/attempt";
import { withStorageLock } from "../utils/extension-storage";
import {
  MEMEX_BACKEND_PROFILE_STORAGE_KEY,
  MEMEX_COMPATIBILITY_STORAGE_KEY,
  memexBackendProfileStoreSchema,
  type CompatibilityStore,
  type MemexBackendProfileStore,
} from "../utils/profiles";

/** The servers of the extension, their compatibility and their sessions. */
export class BackendProfilesStorage {
  constructor(
    private readonly deps: {
      storage: BrowserStorageArea;
      locks: Pick<LockManager, "request">;
    },
  ) {}

  withServersLock<A>(
    work: Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> {
    return withStorageLock(
      MEMEX_BACKEND_PROFILE_STORAGE_KEY,
      work,
      this.deps.locks,
    );
  }

  withCompatibilityLock<A>(
    work: Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> {
    return withStorageLock(
      MEMEX_COMPATIBILITY_STORAGE_KEY,
      work,
      this.deps.locks,
    );
  }

  getServers(): Effect.Effect<MemexBackendProfileStore | null, unknown> {
    return this.read(MEMEX_BACKEND_PROFILE_STORAGE_KEY).pipe(
      Effect.map(
        (value) => memexBackendProfileStoreSchema.safeParse(value).data ?? null,
      ),
    );
  }

  getCompatibility(): Effect.Effect<CompatibilityStore, unknown> {
    return this.read(MEMEX_COMPATIBILITY_STORAGE_KEY).pipe(
      Effect.map((value) => (value as CompatibilityStore | undefined) ?? {}),
    );
  }

  setCompatibility(
    compatibility: CompatibilityStore,
  ): Effect.Effect<void, unknown> {
    return attempt(() =>
      this.deps.storage.set({
        [MEMEX_COMPATIBILITY_STORAGE_KEY]: compatibility,
      }),
    );
  }

  /**
   * One write for both. A removed server is no longer in the list, so nobody
   * could repeat a second write that failed, and its answer would stay.
   */
  setServersAndCompatibility({
    servers,
    compatibility,
  }: {
    servers: MemexBackendProfileStore;
    compatibility: CompatibilityStore;
  }): Effect.Effect<void, unknown> {
    return attempt(async () =>
      this.deps.storage.set({
        [MEMEX_BACKEND_PROFILE_STORAGE_KEY]:
          memexBackendProfileStoreSchema.parse(servers),
        [MEMEX_COMPATIBILITY_STORAGE_KEY]: compatibility,
      }),
    );
  }

  removeSession(authStorageKey: string): Effect.Effect<void, unknown> {
    return attempt(() => this.deps.storage.remove(authStorageKey));
  }

  /**
   * Keeps every auth client of the extension from writing this session, until
   * the extension reloads or the returned function runs. A sign-in that does
   * not end in time is not waited for.
   */
  holdSession(authStorageKey: string): Effect.Effect<() => void> {
    return Effect.callback((resume) => {
      requestAuthSessionLock({
        lock: this.deps.locks,
        storageKey: authStorageKey,
        run: () =>
          new Promise<void>((release) => {
            resume(Effect.succeed(release));
          }),
      }).catch(() => resume(Effect.succeed(() => undefined)));
    });
  }

  private read(key: string): Effect.Effect<unknown, unknown> {
    return attempt(() => this.deps.storage.get(key)).pipe(
      Effect.map((values): unknown => values[key]),
    );
  }
}
