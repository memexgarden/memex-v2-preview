import { Effect } from "effect";
import type { HighlightExportMediaServiceInterface } from "../services/types";
import type { HighlightAnimatorLogicState } from "./animator-types";
import { downloadBlob } from "./animator-utils";
import type { HighlightAnimatorExportFormat } from "./export";
import type { HighlightAnimatorFrameCapture } from "./frame-selection";

const DEFAULT_FPS = 30;

/** The encoders load when the tool opens, in a chunk of their own. */
export const loadExportModule = Effect.tryPromise({
  try: () => import("./export"),
  catch: (error) => error,
});

/** Captures the export frame, encodes the animation and downloads the file. */
export function exportFrameEffect(params: {
  format: HighlightAnimatorExportFormat;
  sourceUrl: string;
  onStart: () => void;
  captureFrame: () => Promise<HighlightAnimatorFrameCapture>;
  getSettings: () => Pick<
    HighlightAnimatorLogicState,
    "color" | "textColor" | "style" | "speedDurationMs"
  >;
  exportMedia: HighlightExportMediaServiceInterface;
}): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    params.onStart();
    const { exportHighlightAnimation } = yield* loadExportModule;
    const capture = yield* Effect.tryPromise({
      try: params.captureFrame,
      catch: (error) => error,
    });
    if (!capture.text || capture.rects.length === 0) {
      return yield* Effect.fail(
        new Error("Select text inside the export frame before exporting."),
      );
    }
    const { color, textColor, style, speedDurationMs } = params.getSettings();
    const result = yield* Effect.tryPromise({
      try: () =>
        exportHighlightAnimation(
          {
            format: params.format,
            frameImageDataUrl: capture.dataUrl,
            highlightRects: capture.rects,
            sourceUrl: params.sourceUrl,
            color,
            textColor,
            style,
            width: capture.width,
            height: capture.height,
            durationMs: speedDurationMs,
            fps: DEFAULT_FPS,
          },
          params.exportMedia,
        ),
      catch: (error) => error,
    });
    yield* Effect.try({
      try: () => downloadBlob(result.blob, result.filename),
      catch: (error) => error,
    });
  }).pipe(
    Effect.mapError(
      (error) =>
        new Error(
          error instanceof Error
            ? error.message
            : "Could not export this animation.",
        ),
    ),
  );
}
