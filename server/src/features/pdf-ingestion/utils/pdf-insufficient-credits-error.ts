export class PdfInsufficientCreditsError extends Error {
  errorCode = "SAVE_CONTENT_INSUFFICIENT_CREDITS";
  constructor() {
    super("Not enough credits to save this PDF");
    this.name = "PdfInsufficientCreditsError";
  }
}
