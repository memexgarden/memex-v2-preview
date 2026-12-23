import { Cause, Effect, Exit, Fiber, Scope } from "effect";

/** Reads live scope state without TypeScript narrowing it across yields. */
export function isScopeClosed(scope: Scope.Scope): boolean {
  return scope.state._tag === "Closed";
}

/** Runs an Obsidian plugin or runtime Effect at the host Promise boundary. */
export function runObsidianEffect<A, E>(
  effect: Effect.Effect<A, E>,
): Promise<A> {
  return Effect.runPromise(effect);
}

/**
 * Owns one Effect Scope for an Obsidian plugin, view, or render child.
 * Closing a pane scope cancels its display work and listeners without
 * affecting sibling panes or the shared plugin runtime.
 */
export class ObsidianResourceScope {
  private scope: Scope.Closeable | null = null;

  get isOpen(): boolean {
    return this.scope != null && this.scope.state._tag !== "Closed";
  }

  current(): Scope.Closeable | null {
    return this.isOpen ? this.scope : null;
  }

  open(parent?: Scope.Scope): Scope.Closeable {
    this.closeSync();
    // Parallel close releases every pane and listener at once. A sequential
    // close would hold them until an accepted vault write finishes.
    const scope = parent
      ? Scope.forkUnsafe(parent, "parallel")
      : Scope.makeUnsafe("parallel");
    this.scope = scope;
    return scope;
  }

  addFinalizer(scope: Scope.Closeable, finalizer: Effect.Effect<void>): void {
    Effect.runSync(Scope.addFinalizer(scope, finalizer));
  }

  addCleanup(scope: Scope.Closeable, cleanup: () => void): void {
    this.addFinalizer(scope, Effect.sync(cleanup));
  }

  fork<A, E>(
    scope: Scope.Closeable,
    effect: Effect.Effect<A, E, Scope.Scope>,
  ): Fiber.Fiber<A, E> {
    return Effect.runSync(
      Effect.forkIn(Scope.provide(scope)(effect), scope, {
        startImmediately: true,
      }),
    );
  }

  async runScoped<A, E>(
    scope: Scope.Closeable,
    effect: Effect.Effect<A, E, Scope.Scope>,
  ): Promise<A | undefined> {
    if (scope.state._tag === "Closed") {
      return undefined;
    }

    const fiber = this.fork(scope, effect);
    const exit = await Effect.runPromise(Fiber.await(fiber));
    if (Exit.isSuccess(exit)) {
      return exit.value;
    }
    if (Cause.hasInterruptsOnly(exit.cause)) {
      return undefined;
    }
    throw Cause.squash(exit.cause);
  }

  closeSync(): void {
    const scope = this.scope;
    this.scope = null;
    if (scope != null && scope.state._tag !== "Closed") {
      Effect.runFork(Scope.close(scope, Exit.void));
    }
  }

  async close(): Promise<void> {
    const scope = this.scope;
    this.scope = null;
    if (scope != null && scope.state._tag !== "Closed") {
      await Effect.runPromise(Scope.close(scope, Exit.void));
    }
  }
}
