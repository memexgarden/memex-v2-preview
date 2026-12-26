/** A request that failed after others were queued. A start still needs their ids. */
export class MediaTranscriptionQueueError extends Error {
  readonly requestIds: string[];

  constructor(params: { cause: unknown; requestIds: string[] }) {
    super("Not all transcriptions of the content could be queued", {
      cause: params.cause,
    });
    this.name = "MediaTranscriptionQueueError";
    this.requestIds = params.requestIds;
  }
}
