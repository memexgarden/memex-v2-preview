/** Starts the Kindle login one time for each account, also when the page opens again. */
export class GetStartedKindleLogin {
  private startedForUserId: string | null = null;
  private login: Promise<void> = Promise.resolve();
  /** The run of the page that waits for the login. */
  private waitingSignal: AbortSignal | null = null;

  constructor(private readonly startLogin: () => Promise<void>) {}

  /** Gives the login to wait for, or null when this run of the page waits already. */
  join(userId: string, signal: AbortSignal): Promise<void> | null {
    if (this.startedForUserId !== userId) {
      this.startedForUserId = userId;
      this.waitingSignal = null;
      this.login = this.startLogin().catch((error) =>
        console.error("Failed to start Kindle login flow", error),
      );
    }
    if (this.waitingSignal === signal) return null;
    this.waitingSignal = signal;
    return this.login;
  }
}
