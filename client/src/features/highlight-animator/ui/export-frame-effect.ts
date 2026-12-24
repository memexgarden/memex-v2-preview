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

/** Captures the frame, makes its file and downloads it. A stop ends each step. */
export function exportFrameEffect(params: {
  format: HighlightAnimatorExportFormat;
  sourceUrl: string;
  onStart: () => void;
  captureFrame: () => Effect.Effect<HighlightAnimatorFrameCapture, unknown>;
  getSettings: () => Pick<
    HighlightAnimatorLogicState,
    "color" | "textColor" | "style" | "speedDurationMs"
  >;
  exportMedia: HighlightExportMediaServiceInterface;
}): Effect.Effect<void, Error> {
  return Effect.gen(function* () {
    params.onStart();
    const { exportHighlightAnimation } = yield* loadExportModule;
    const capture = yield* params.captureFrame();
    if (!capture.text || capture.rects.length === 0) {
      return yield* Effect.fail(
        new Error("Select text inside the export frame before exporting."),
      );
    }
    const { color, textColor, style, speedDurationMs } = params.getSettings();
    const { blob, filename } = yield* exportHighlightAnimation(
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
    );
    downloadBlob(blob, filename);
  }).pipe(
    // A canvas or recorder call that throws also shows its message.
    Effect.catchDefect((defect) => Effect.fail(defect)),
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
