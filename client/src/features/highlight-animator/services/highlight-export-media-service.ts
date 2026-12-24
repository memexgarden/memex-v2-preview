import { Effect } from "effect";
import { loadImage } from "../utils/load-image";
import type { HighlightExportMediaServiceInterface } from "./types";

type CanvasRecording = Parameters<
  HighlightExportMediaServiceInterface["recordCanvas"]
>[0];

const VIDEO_EXPORT_MIME_TYPES: Record<"webm" | "mp4", string[]> = {
  webm: ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"],
  mp4: ["video/mp4;codecs=avc1.42E01E", "video/mp4"],
};

/** Draws the frames at their times while the recorder runs, and gives the video. */
function recordFrames(
  recorder: MediaRecorder,
  { mimeType, fps, durationMs, drawFrame }: CanvasRecording,
): Effect.Effect<Blob, Error> {
  const frameCount = Math.max(1, Math.round((durationMs / 1000) * fps));
  const frameIntervalMs = durationMs / frameCount;
  const video = Effect.callback<Blob, Error>((resume) => {
    const chunks: BlobPart[] = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size > 0) {
        chunks.push(event.data);
      }
    });
    recorder.addEventListener("stop", () =>
      resume(Effect.succeed(new Blob(chunks, { type: mimeType }))),
    );
    recorder.addEventListener("error", (event) =>
      resume(Effect.fail(new Error("Video export failed.", { cause: event }))),
    );
  });
  const drawFrames = Effect.gen(function* () {
    recorder.start();
    const startedAt = performance.now();
    for (let frameIndex = 1; frameIndex <= frameCount; frameIndex += 1) {
      yield* Effect.sleep(
        startedAt + frameIndex * frameIntervalMs - performance.now(),
      );
      if (recorder.state === "inactive") return;
      drawFrame(frameIndex / frameCount);
    }
    recorder.stop();
  });
  // Interruptible, so that a frame that fails ends the wait for the video. A
  // close of the tool does not reach the two parts of a started export.
  return Effect.all(
    [Effect.interruptible(video), Effect.interruptible(drawFrames)],
    { concurrency: "unbounded" },
  ).pipe(Effect.map(([blob]) => blob));
}

export class HighlightExportMediaService implements HighlightExportMediaServiceInterface {
  getSupportedVideoMimeType(format: "webm" | "mp4"): string | null {
    if (typeof MediaRecorder === "undefined") {
      return null;
    }
    return (
      VIDEO_EXPORT_MIME_TYPES[format].find((mimeType) =>
        MediaRecorder.isTypeSupported(mimeType),
      ) ?? null
    );
  }
  loadImage(dataUrl: string): Effect.Effect<HTMLImageElement, Error> {
    return loadImage({
      src: dataUrl,
      errorMessage: "Could not load page frame.",
    });
  }
  recordCanvas(params: CanvasRecording): Effect.Effect<Blob, Error> {
    return Effect.suspend(() => {
      params.drawFrame(0);
      return Effect.acquireUseRelease(
        Effect.sync(() => params.canvas.captureStream(params.fps)),
        (stream) =>
          Effect.acquireUseRelease(
            Effect.sync(
              () => new MediaRecorder(stream, { mimeType: params.mimeType }),
            ),
            (recorder) => recordFrames(recorder, params),
            (recorder) =>
              Effect.sync(() => {
                if (recorder.state !== "inactive") recorder.stop();
              }),
          ),
        (stream) =>
          Effect.sync(() => {
            for (const track of stream.getTracks()) track.stop();
          }),
      );
    });
  }
}
