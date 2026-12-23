export class SharedInviteLookupError extends Error {
  constructor(
    message: string,
    readonly errorCode:
      "SHARED_INVITE_KEY_REQUIRED" | "SHARED_INVITE_NOT_FOUND",
  ) {
    super(message);
  }
}
