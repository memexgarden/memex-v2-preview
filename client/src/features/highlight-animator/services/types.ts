import type { Effect } from "effect";

export interface HighlightProxyServiceInterface {
  fetchResource(url: string, signal?: AbortSignal): Promise<Response>;
  fetchFrameHtml(url: string, signal: AbortSignal): Promise<Response>;
}

export interface HighlightExportMediaServiceInterface {
  getSupportedVideoMimeType(format: "webm" | "mp4"): string | null;
  loadImage(dataUrl: string): Effect.Effect<HTMLImageElement, Error>;
  /** Records the frames as a video. A stop releases the recorder and its stream. */
  recordCanvas(params: {
    canvas: HTMLCanvasElement;
    mimeType: string;
    fps: number;
    durationMs: number;
    drawFrame: (progress: number) => void;
  }): Effect.Effect<Blob, Error>;
}
