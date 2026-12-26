export class XSyncApiError extends Error {
  /** X rejected the user's own sign-in or keys, not Memex's app. */
  readonly credentialsRejected: boolean;
  /** The time in milliseconds after which X answers again. */
  readonly retryAt?: number;

  constructor(
    message: string,
    readonly status: number,
    details: { credentialsRejected?: boolean; retryAt?: number } = {},
  ) {
    super(message);
    this.name = "XSyncApiError";
    this.credentialsRejected = details.credentialsRejected ?? false;
    this.retryAt = details.retryAt;
  }
}
