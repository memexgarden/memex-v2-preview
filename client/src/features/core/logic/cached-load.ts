import { Effect, Exit, Fiber } from "effect";
import { forwardAbort } from "./forward-abort.js";

type CachedLoadRunner =
  | {
      run: (work: () => Promise<void>) => Promise<void>;
      runEffect?: never;
    }
  | {
      run?: never;
      runEffect: (work: () => Effect.Effect<void, unknown>) => Promise<void>;
    };

type CachedLoadProps<Key = void, Value = unknown> = {
  /** The plugin's signal. */
  signal: AbortSignal | (() => AbortSignal);
  fetch: (
    key: Key,
    signal: AbortSignal,
  ) => Promise<Value> | Effect.Effect<Value, unknown>;
  store: (key: Key, value: Value) => void;
  /** The most keys that stay loaded. Without it, each key stays. */
  limit?: number;
  /** Removes the value of a key from the state. Needed with `limit`. */
  evict?: (key: Key) => void;
} & CachedLoadRunner;

function runAttempt<A, E>(
  effect: Effect.Effect<A, E>,
  cancelSignal: AbortSignal,
): Effect.Effect<Exit.Exit<A, E>> {
  return Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(effect, { startImmediately: true });
    if (cancelSignal.aborted) {
      yield* Fiber.interrupt(fiber);
      return yield* Fiber.await(fiber);
    }
    const onAbort = () => {
      fiber.interruptUnsafe();
    };
    cancelSignal.addEventListener("abort", onAbort, { once: true });
    return yield* Effect.ensuring(
      Fiber.await(fiber),
      Effect.sync(() => {
        cancelSignal.removeEventListener("abort", onAbort);
      }),
    );
  });
}

/**
 * Loads one kind of server data into a global plugin's state, and keeps the
 * state as the cache. A global data plugin keeps one `CachedLoad` for each kind
 * of data that it holds, such as a list, or a record that a page opens by ID.
 *
 * - `hold(key)` is for a Logic that shows the key. It gives the release
 *   function, which the Logic registers as a cleanup. A held key is never
 *   evicted, and a key that was loaded while held is fresh.
 * - `ensure(key)` starts a page's load. A fresh key loads nothing. A key that
 *   no Logic holds is stale, and `ensure` loads it again. The value that the
 *   state holds stays there while the load runs, so a second visit shows it at
 *   once.
 * - `refresh(key)` loads the key also when it is fresh, such as for a form
 *   that must start from the newest saved version.
 * - `writeMerged()` is for a write whose changes the plugin merged into the
 *   state. A load that is running fetches again before it stores, so an old
 *   response never replaces the merged changes. It loads nothing else: the
 *   write's response has the changes.
 * - `reset()` is for the plugin's own `reset()`.
 *
 * With `limit`, at most that many keys stay loaded. After a load, the least
 * recently used key that no Logic holds goes first, and `evict` removes its
 * value from the state. The cache is in memory only.
 *
 * Loads of one instance never overlap, because they run through one task of
 * the plugin: `executeTask` ignores a call while the same task runs.
 */
export class CachedLoad<Key = void, Value = unknown> {
  /** The loaded keys, least recently used first. */
  private readonly loaded = new Map<Key, { stale: boolean }>();
  private readonly holders = new Map<Key, number>();
  private readonly pending = new Map<Key, Promise<void>>();
  /** The last queued run. A new run starts after it has settled. */
  private tail: Promise<void> | null = null;
  private controller: AbortController | null = null;
  /** Counts the writes, so that a load that a write overtook fetches again. */
  private writes = 0;
  /** Counts the resets, so that a load that a reset overtook stores nothing. */
  private resets = 0;

  constructor(private readonly props: CachedLoadProps<Key, Value>) {}

  /** Calls for the same key share the pending Promise, including its rejection. */
  ensure(key: Key): Promise<void> {
    const running = this.pending.get(key);
    if (running) {
      return running;
    }
    const entry = this.loaded.get(key);
    if (entry && !entry.stale) {
      this.touch(key);
      return Promise.resolve();
    }
    const resets = this.resets;
    const start = () =>
      resets === this.resets ? this.runLoad(key, resets) : Promise.resolve();
    const run = this.tail ? this.tail.then(start, start) : start();
    const promise: Promise<void> = run.finally(() => {
      if (this.pending.get(key) === promise) {
        this.pending.delete(key);
      }
      if (this.tail === promise) {
        this.tail = null;
      }
    });
    this.pending.set(key, promise);
    this.tail = promise;
    return promise;
  }

  /** Like `ensure`, but a fresh key also loads again. */
  refresh(key: Key): Promise<void> {
    const entry = this.loaded.get(key);
    if (entry) {
      entry.stale = true;
    }
    return this.ensure(key);
  }

  /** Gives the release function. Each call needs its own release. */
  hold(key: Key): () => void {
    this.holders.set(key, (this.holders.get(key) ?? 0) + 1);
    if (this.loaded.has(key)) {
      this.touch(key);
    }
    let held = true;
    return () => {
      if (!held) {
        return;
      }
      held = false;
      const count = (this.holders.get(key) ?? 1) - 1;
      if (count > 0) {
        this.holders.set(key, count);
        return;
      }
      this.holders.delete(key);
      const entry = this.loaded.get(key);
      if (entry) {
        entry.stale = true;
      }
      this.evictOverLimit();
    };
  }

  /** Call after the plugin merged the changes of a write into the state. */
  writeMerged(): void {
    this.writes += 1;
    this.controller?.abort();
  }

  /** The key is no longer loaded, for example after a 404. */
  forget(key: Key): void {
    this.loaded.delete(key);
  }

  reset(): void {
    this.resets += 1;
    this.controller?.abort();
    this.loaded.clear();
    this.pending.clear();
    // `holders` stays: each holder is a Logic that still lives, and it calls
    // its release later. `tail` stays: the next run waits for the run that the
    // reset cancelled.
  }

  private touch(key: Key): void {
    const entry = this.loaded.get(key);
    if (entry) {
      this.loaded.delete(key);
      this.loaded.set(key, entry);
    }
  }

  private evictOverLimit(): void {
    const { limit, evict } = this.props;
    if (limit === undefined) {
      return;
    }
    for (const key of this.loaded.keys()) {
      if (this.loaded.size <= limit) {
        return;
      }
      if (!this.holders.has(key) && !this.pending.has(key)) {
        this.loaded.delete(key);
        evict?.(key);
      }
    }
  }

  private currentSignal(): AbortSignal {
    return typeof this.props.signal === "function"
      ? this.props.signal()
      : this.props.signal;
  }

  private runLoad(key: Key, resets: number): Promise<void> {
    if (this.props.runEffect) {
      return this.props.runEffect(() => this.load(key, resets));
    }
    // Existing runners can await work() or attach a rejection handler to it.
    return this.props.run(() => Effect.runPromise(this.load(key, resets)));
  }

  private createFetchEffect(
    key: Key,
    signal: AbortSignal,
  ): Effect.Effect<Value, unknown> {
    return Effect.suspend(() => {
      let result: Promise<Value> | Effect.Effect<Value, unknown>;
      try {
        result = this.props.fetch(key, signal);
      } catch (error) {
        return Effect.fail(error);
      }
      if (Effect.isEffect(result)) {
        return result;
      }
      return Effect.tryPromise({
        try: () => result,
        catch: (error) => error,
      });
    });
  }

  private load(key: Key, resets: number): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const runSignal = this.currentSignal();
      for (;;) {
        if (resets !== this.resets || runSignal.aborted) {
          return;
        }
        const writes = this.writes;
        const controller = new AbortController();
        this.controller = controller;
        const unlink = forwardAbort(runSignal, controller);
        const { signal } = controller;
        const exit = yield* Effect.ensuring(
          Effect.onInterrupt(
            runAttempt(this.createFetchEffect(key, signal), signal),
            () =>
              Effect.sync(() => {
                controller.abort();
              }),
          ),
          Effect.sync(() => {
            unlink();
            if (this.controller === controller) {
              this.controller = null;
            }
          }),
        );
        if (resets !== this.resets || runSignal.aborted) {
          return;
        }
        if (writes !== this.writes) {
          continue;
        }
        if (Exit.isFailure(exit)) {
          return yield* Effect.failCause(exit.cause);
        }
        this.loaded.delete(key);
        this.loaded.set(key, { stale: !this.holders.has(key) });
        this.props.store(key, exit.value);
        this.evictOverLimit();
        return;
      }
    });
  }
}
