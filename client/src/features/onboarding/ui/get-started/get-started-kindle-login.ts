import { Effect } from "effect";
import { tryStep } from "./get-started-helpers";

/** Starts the Kindle login one time for each account, also when the page opens again. */
export class GetStartedKindleLogin {
  private startedForUserId: string | null = null;
  /** The task queue of the page gives a Promise, which each run can wait for. */
  private login: Promise<void> = Promise.resolve();
  /** The run of the page that waits for the login. */
  private waitingSignal: AbortSignal | null = null;

  constructor(
    private readonly deps: {
      startLogin(): Promise<void>;
      runTask(login: Effect.Effect<void, unknown>): Promise<void>;
    },
  ) {}

  /** Waits for the login, then opens the dashboard. A run of the page waits one time. */
  joinEffect({
    userId,
    signal,
    openDashboard,
  }: {
    userId: string;
    signal: AbortSignal;
    openDashboard: Effect.Effect<void, unknown>;
  }): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      if (this.startedForUserId !== userId) {
        this.startedForUserId = userId;
        this.waitingSignal = null;
        this.login = this.deps.runTask(this.loginEffect());
      }
      if (this.waitingSignal === signal) return Effect.void;
      this.waitingSignal = signal;
      const { login } = this;
      return tryStep(() => login).pipe(
        Effect.ignore,
        Effect.andThen(openDashboard),
      );
    });
  }

  private loginEffect(): Effect.Effect<void, unknown> {
    return tryStep(() => this.deps.startLogin()).pipe(
      Effect.tapError((error) =>
        Effect.sync(() =>
          console.error("Failed to start Kindle login flow", error),
        ),
      ),
      Effect.uninterruptible,
    );
  }
}
