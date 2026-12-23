export class PdfSourceFetchError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "PdfSourceFetchError";
  }
}
