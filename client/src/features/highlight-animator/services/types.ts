export interface HighlightProxyServiceInterface {
  fetchResource(url: string): Promise<Response>;
  fetchFrameHtml(url: string, signal: AbortSignal): Promise<Response>;
}

export interface HighlightExportMediaServiceInterface {
  getSupportedVideoMimeType(format: "webm" | "mp4"): string | null;
  loadImage(dataUrl: string): Promise<HTMLImageElement>;
  recordCanvas(params: {
    canvas: HTMLCanvasElement;
    mimeType: string;
    fps: number;
    durationMs: number;
    drawFrame: (progress: number) => Promise<void>;
  }): Promise<Blob>;
}
