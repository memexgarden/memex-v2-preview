import { Effect } from "effect";
import { requestAuthSessionLock } from "@/features/core/utils/auth-session-lock";
import type { BrowserStorageArea } from "@/features/local-storage/storage/types";

const LINKED_SESSION_KEY = "memex-auth-extension-link-session-v1";

/**
 * The session this client already linked or received through the browser's
 * sign-in link. Only a session that differs from it records a new link, so a
 * restart does not undo a sign-out on the other side.
 */
export class AuthExtensionSessionLinkStorage {
  constructor(
    private readonly deps: {
      storage: BrowserStorageArea;
      /** Not there on a web app without HTTPS. */
      locks: LockManager | undefined;
    },
  ) {}
  /**
   * Runs in one tab at a time, so that only one tab links a new session. The
   * work always ends once it started: a link that the server accepted must
   * also be recorded.
   */
  runInOneTab<A>(work: Effect.Effect<A, unknown>): Effect.Effect<A, unknown> {
    const { locks: lock } = this.deps;
    const run = Effect.uninterruptible(work);
    if (!lock) return run;
    return Effect.acquireUseRelease(
      Effect.tryPromise({
        try: () =>
          new Promise<() => void>((resolve, reject) => {
            requestAuthSessionLock({
              lock,
              storageKey: LINKED_SESSION_KEY,
              run: () => new Promise<void>(resolve),
            }).catch(reject);
          }),
        catch: (error) => error,
      }),
      () => run,
      (release) => Effect.sync(release),
    );
  }
  async getLinkedSessionId(): Promise<string | null> {
    const values = await this.deps.storage.get(LINKED_SESSION_KEY);
    const value: unknown = values[LINKED_SESSION_KEY];
    return typeof value === "string" ? value : null;
  }
  setLinkedSessionId(sessionId: string): Promise<void> {
    return this.deps.storage.set({ [LINKED_SESSION_KEY]: sessionId });
  }
}
