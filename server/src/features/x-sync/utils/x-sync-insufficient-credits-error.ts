export class XSyncInsufficientCreditsError extends Error {
  constructor() {
    super("Your credits ran out, so X sync is paused until you add more");
    this.name = "XSyncInsufficientCreditsError";
  }
}
