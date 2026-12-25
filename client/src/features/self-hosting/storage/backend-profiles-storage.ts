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
  type MemexBackendProfile,
  type MemexBackendProfileStore,
} from "../utils/profiles";

export type ServerRemoval = {
  removed: MemexBackendProfile;
  /** The servers that stay. */
  store: MemexBackendProfileStore;
};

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

  /** Writes what `change` returns. It returns null to leave the records as they are. */
  updateCompatibility(
    change: (stored: {
      servers: MemexBackendProfile[];
      compatibility: CompatibilityStore;
    }) => CompatibilityStore | null,
  ): Effect.Effect<void, unknown> {
    return this.withCompatibilityLock(
      Effect.gen({ self: this }, function* () {
        const servers = (yield* this.getServers())?.profiles ?? [];
        const compatibility = yield* this.getCompatibility();
        const changed = change({ servers, compatibility });
        if (changed) {
          yield* this.write({ [MEMEX_COMPATIBILITY_STORAGE_KEY]: changed });
        }
      }),
    );
  }

  /**
   * Removes the session of a server, then the server. Run it in the lock of the
   * servers.
   */
  removeServer({
    plan,
    keepCompatibility,
  }: {
    /** Throws when the server must stay. */
    plan: (store: MemexBackendProfileStore | null) => ServerRemoval;
    keepCompatibility: (
      compatibility: CompatibilityStore,
      servers: MemexBackendProfile[],
    ) => CompatibilityStore;
  }): Effect.Effect<ServerRemoval, unknown> {
    return Effect.gen({ self: this }, function* () {
      const stored = yield* this.getServers();
      const removal = yield* Effect.try({
        try: () => plan(stored),
        catch: (error) => error,
      });
      const { removed, store } = removal;
      // Without its session the background signs in again through the sign-in
      // link of the browser, so nothing may write the session until the reload.
      const releaseSession = yield* this.holdSession(removed.authStorageKey);
      // The session goes first. If the save then fails, the server stays in
      // the list and a second removal ends the work. The other order can keep
      // a session that comes back when the user adds the server again.
      yield* attempt(() =>
        this.deps.storage.remove(removed.authStorageKey),
      ).pipe(
        Effect.andThen(this.saveServers(store, keepCompatibility)),
        Effect.tapError(() => Effect.sync(releaseSession)),
      );
      return removal;
    });
  }

  private saveServers(
    store: MemexBackendProfileStore,
    keepCompatibility: (
      compatibility: CompatibilityStore,
      servers: MemexBackendProfile[],
    ) => CompatibilityStore,
  ): Effect.Effect<void, unknown> {
    return this.withCompatibilityLock(
      Effect.gen({ self: this }, function* () {
        const compatibility = yield* this.getCompatibility();
        // One write for both. A removed server is no longer in the list, so
        // nobody could repeat a second write that failed, and its answer would
        // stay.
        yield* this.write({
          [MEMEX_BACKEND_PROFILE_STORAGE_KEY]: store,
          [MEMEX_COMPATIBILITY_STORAGE_KEY]: keepCompatibility(
            compatibility,
            store.profiles,
          ),
        });
      }),
    );
  }

  private withCompatibilityLock<A>(
    work: Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> {
    return withStorageLock(
      MEMEX_COMPATIBILITY_STORAGE_KEY,
      work,
      this.deps.locks,
    );
  }

  private getServers(): Effect.Effect<
    MemexBackendProfileStore | null,
    unknown
  > {
    return this.read(MEMEX_BACKEND_PROFILE_STORAGE_KEY).pipe(
      Effect.map(
        (value) => memexBackendProfileStoreSchema.safeParse(value).data ?? null,
      ),
    );
  }

  private getCompatibility(): Effect.Effect<CompatibilityStore, unknown> {
    return this.read(MEMEX_COMPATIBILITY_STORAGE_KEY).pipe(
      Effect.map((value) => (value as CompatibilityStore | undefined) ?? {}),
    );
  }

  /**
   * Keeps every auth client of the extension from writing this session, until
   * the extension reloads or the returned function runs. A sign-in that does
   * not end in time is not waited for.
   */
  private holdSession(authStorageKey: string): Effect.Effect<() => void> {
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

  private write(items: Record<string, unknown>): Effect.Effect<void, unknown> {
    return attempt(() => this.deps.storage.set(items));
  }
}
