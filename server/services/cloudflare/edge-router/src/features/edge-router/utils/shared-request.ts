import { Effect, type Exit } from "effect";

/**
 * One request for all clients that ask for the same thing. It stops when the
 * last client leaves. A client that leaves earlier does not stop it for the
 * others.
 *
 * The clients can be different requests of the Worker, and each may use only
 * its own I/O. The two promises continue each side in its own invocation.
 */
export class SharedRequest<A, E> {
  private clientCount = 0;

  private constructor(
    /** Resolves when the request ends, also after a failure or a stop. */
    readonly settled: Promise<Exit.Exit<A, E>>,
    private readonly stop: () => void,
  ) {}

  static start<A, E>(
    work: Effect.Effect<A, E>,
  ): Effect.Effect<SharedRequest<A, E>> {
    return Effect.map(
      Effect.forkDetach(work, { startImmediately: true }),
      (fiber) => {
        let stop!: () => void;
        void new Promise<void>((resolve) => {
          stop = resolve;
        }).then(() => fiber.interruptUnsafe());
        return new SharedRequest(
          new Promise((resolve) => {
            fiber.addObserver(resolve);
          }),
          stop,
        );
      },
    );
  }

  /** Waits for the result as one client. An interruption is a client that leaves. */
  readonly join: Effect.Effect<A, E> = Effect.suspend(() => {
    this.clientCount += 1;
    return Effect.flatten(Effect.promise(() => this.settled));
  }).pipe(
    Effect.onInterrupt(() =>
      Effect.sync(() => {
        this.clientCount -= 1;
        if (this.clientCount === 0) this.stop();
      }),
    ),
  );

  get isAbandoned(): boolean {
    return this.clientCount === 0;
  }
}
