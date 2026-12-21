export class MemexGardenNotConnectedError extends Error {
  readonly httpStatus = 409;
  readonly errorCode = "MEMEX_SERVICES_NOT_CONNECTED";
  constructor() {
    super(
      "This server gets social content from memex.garden. Connect a memex.garden account in the server settings to save or fetch social posts and videos.",
    );
    this.name = "MemexGardenNotConnectedError";
  }
}
