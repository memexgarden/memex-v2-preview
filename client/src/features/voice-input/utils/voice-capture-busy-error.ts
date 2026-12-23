export class VoiceCaptureBusyError extends Error {
  constructor() {
    super("Another recording is already in progress.");
  }
}
