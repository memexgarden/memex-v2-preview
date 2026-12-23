export class RedditShareUrlResolutionError extends Error {
  readonly code = "WEB_FETCH_FAILED";

  constructor(
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = "RedditShareUrlResolutionError";
  }
}
