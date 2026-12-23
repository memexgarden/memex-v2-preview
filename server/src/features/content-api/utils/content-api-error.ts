export class ContentApiError extends Error {
  readonly httpStatus = 400;
  constructor(
    readonly errorCode: "unsupported_content_type" | "invalid_url",
    message: string,
  ) {
    super(message);
    this.name = "ContentApiError";
  }
}
