import type { Effect } from "effect";

export interface ChatIndexingServiceInterface {
  /** Starts the request without a wait. A final failure is logged. */
  start(params: { userId: string; threadId: string }): void;
  /**
   * For the shutdown, after the last run. Waits for the requests that were
   * sent, and ends the waits for another try.
   */
  settled(): Effect.Effect<void>;
}
