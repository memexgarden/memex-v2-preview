import { Effect } from "effect";

/** Admits the runs of one conversation in the order of their requests. */
export class ConversationAdmissions {
  private readonly last = new Map<string, Promise<void>>();

  isActive(): boolean {
    return this.last.size > 0;
  }

  run<Admitted>(
    key: string,
    admit: Effect.Effect<Admitted, unknown>,
  ): Effect.Effect<Admitted, unknown> {
    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const previous = this.last.get(key);
        const { promise, resolve } = Promise.withResolvers<void>();
        this.last.set(key, promise);
        return { previous, promise, resolve };
      }),
      ({ previous }) =>
        Effect.andThen(
          Effect.promise(async () => previous),
          admit,
        ),
      ({ promise, resolve }) =>
        Effect.sync(() => {
          resolve();
          if (this.last.get(key) === promise) this.last.delete(key);
        }),
    );
  }
}
