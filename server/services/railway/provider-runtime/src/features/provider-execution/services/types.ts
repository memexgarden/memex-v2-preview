export interface ChatIndexingServiceInterface {
  /** Starts the request without a wait. A final failure is logged. */
  start(params: { userId: string; threadId: string }): void;
  /** Waits for the requests that were started. */
  settled(): Promise<void>;
}
