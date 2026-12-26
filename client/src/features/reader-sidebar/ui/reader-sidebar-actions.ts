import { Effect } from "effect";
import { toastManager } from "@/features/core/ui/coss/toast";
import type { TranscriptSegment } from "@app/common/features/transcript-display/types";
import type { BackgroundModuleRemoteInterfaces } from "@/features/core/live/background-worker/types";
import type { ExtUIContextType } from "@/features/core/live/ui/types";
import { resolveCurrentContentEntity } from "@/features/core/utils/content-entity-cache";
import type { ReaderSidebarContent } from "../types";
import { formatTranscriptForCopy } from "../utils/transcript-copy-format";
import { buildTranscriptSegmentSelectors } from "../utils/transcript-segment-selectors";

export interface AddTranscriptReferencesParams {
  segments: TranscriptSegment[];
  transcript: TranscriptSegment[];
  globalLogic: ExtUIContextType["globalLogic"];
  events: ExtUIContextType["events"];
  onError: (error: unknown) => void;
}

/** Rule W: adding references finishes even when the reader closes meanwhile. */
export function addTranscriptSegmentsAsReferencesEffect({
  segments,
  transcript,
  globalLogic,
  events,
  onError,
}: AddTranscriptReferencesParams): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      const targetEntity = resolveCurrentContentEntity(globalLogic.state);
      if (targetEntity == null || segments.length === 0) {
        events.emitDetached({
          type: "showError",
          errorCategory: "red",
          message:
            "Could not add this transcript reference. Reload the page and try again.",
        });
        return;
      }

      const selectors = yield* Effect.tryPromise({
        try: () =>
          buildTranscriptSegmentSelectors({
            segments,
            transcript,
            targetEntity,
            now: Date.now(),
          }),
        catch: (error) => error,
      });
      globalLogic.addContentEntitiesToCache(selectors);
      events.emitDetached({
        type: "editorCommandRequested",
        target: "agent-chat",
        routing: "last-active-editor",
        operations: [
          ...selectors.map((selector) => ({
            type: "insertReference" as const,
            contentEntityId: selector.id,
            contentEntity: selector,
          })),
          {
            type: "focus" as const,
            mode: "focusEndWithoutHostScroll" as const,
            force: true,
          },
        ],
      });
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          onError(error);
          events.emitDetached({
            type: "showError",
            errorCategory: "red",
            message:
              "Could not add this transcript reference. Reload the page and try again.",
          });
        }),
      ),
    ),
  );
}

export interface CopyReaderContentParams {
  format: "markdown" | "html" | "rich-text";
  selectedSegments: TranscriptSegment[];
  content: ReaderSidebarContent | null;
  transcript: TranscriptSegment[];
  clipboard: ExtUIContextType["services"]["clipboard"];
  errorHandling: BackgroundModuleRemoteInterfaces["errorHandling"];
  signal: AbortSignal;
}

/** Rule W: the user asked for this copy, so it finishes even when the reader closes meanwhile. */
export function copyReaderContentEffect({
  format,
  selectedSegments,
  content,
  transcript,
  clipboard,
  errorHandling,
  signal,
}: CopyReaderContentParams): Effect.Effect<void, unknown> {
  return Effect.uninterruptible(
    Effect.gen(function* () {
      if (content?.type === "text") {
        yield* Effect.tryPromise({
          try: () => clipboard.copyText(content.text),
          catch: (error) => error,
        });
        return;
      }

      const segments =
        selectedSegments.length > 0 ? selectedSegments : transcript;
      const sourceUrl =
        content?.type === "youtube-transcript"
          ? (content.sourceUrl ??
            `https://www.youtube.com/watch?v=${content.videoId}`)
          : window.location.href;
      const { markdown, html } = yield* Effect.try({
        try: () => formatTranscriptForCopy({ transcript: segments, sourceUrl }),
        catch: (error) => error,
      });

      if (format === "rich-text") {
        yield* Effect.tryPromise({
          try: () =>
            clipboard.copyRichContent(
              { html, plainText: markdown },
              { fallbackText: markdown },
            ),
          catch: (error) => error,
        });
      } else {
        yield* Effect.tryPromise({
          try: () => clipboard.copyText(format === "html" ? html : markdown),
          catch: (error) => error,
        });
      }
    }).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          errorHandling.events.emitDetached({
            type: "captureError",
            error,
            options: {
              context: "reader-sidebar:copy-content",
              errorClass: "yellow",
            },
          });
          if (!signal.aborted) {
            toastManager.add({
              type: "error",
              title: "Could not copy reader content",
            });
          }
        }),
      ),
    ),
  );
}
