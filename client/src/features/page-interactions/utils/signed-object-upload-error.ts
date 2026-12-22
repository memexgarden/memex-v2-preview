export class SignedObjectUploadError extends Error {
  constructor(readonly status: number) {
    super(`Signed object upload failed: ${status}`);
    this.name = "SignedObjectUploadError";
  }
}
