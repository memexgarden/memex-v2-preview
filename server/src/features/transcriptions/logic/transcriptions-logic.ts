import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import type { MediaTranscription } from "@app/common/features/media-transcription/types";
import { getTranscriptionUsageMicrosForDurationSeconds } from "@app/common/features/core/utils/billing/transcription-billing";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync, databaseStep } from "../../core/utils/attempt";
import type { TranscribeMediaInput, TranscriptionsWorkflow } from "../types";

// Longest stated duration accepted for one request. Larger finite values would
// overflow the charge and the provider's millisecond limit.
const MAX_TRANSCRIBE_MEDIA_DURATION_SECONDS = 24 * 60 * 60;

interface TranscriptionsLogicProps {
  storage: FunctionHandlerDeps["storage"];
  services: Pick<FunctionHandlerDeps["services"], "assemblyAI" | "logger">;
  getServerTimestamp: FunctionHandlerDeps["getServerTimestamp"];
  contentBillingWorkflow: Pick<
    FunctionHandlerDeps["contentBillingWorkflow"],
    "chargeUsageBalance"
  >;
}

/** Checks a request before anything is charged for it. */
function readOrder(payload: TranscribeMediaInput, userId: string | null) {
  const { audioUrl, audioBase64, metadata } = payload;
  if (!audioUrl && !audioBase64)
    throw new Error("audioUrl or audioBase64 is required");
  if (!userId) throw new Error("User must be authenticated");
  const maxDurationSeconds = metadata?.duration;
  if (
    typeof maxDurationSeconds !== "number" ||
    !Number.isFinite(maxDurationSeconds) ||
    maxDurationSeconds <= 0
  )
    throw new Error("metadata.duration is required");
  if (maxDurationSeconds > MAX_TRANSCRIBE_MEDIA_DURATION_SECONDS)
    throw new Error(
      `metadata.duration must be at most ${MAX_TRANSCRIBE_MEDIA_DURATION_SECONDS} seconds`,
    );
  const usageMicros = getTranscriptionUsageMicrosForDurationSeconds(
    maxDurationSeconds,
    { transcriptionQuality: "standard" },
  );
  // chargeUsageBalance treats an unusable amount as free, so the debit
  // has to be a real positive amount before it gets there.
  if (!Number.isSafeInteger(usageMicros) || usageMicros <= 0)
    throw new Error("Transcription charge could not be calculated");
  if (audioUrl && !URL.canParse(audioUrl))
    throw new Error("Invalid audioUrl format");
  return {
    userId,
    maxDurationSeconds,
    usageMicros,
    audioUrl,
    audioBase64,
  };
}

export class TranscriptionsLogic
  extends Logic<TranscriptionsLogicProps, Record<string, never>>
  implements TranscriptionsWorkflow
{
  constructor(deps: TranscriptionsLogicProps) {
    super({ deps, initialState: {} });
  }

  /** A stop waits for a paid transcription, so that its text is not lost. */
  transcribeMedia(
    payload: TranscribeMediaInput,
    userId: string | null,
  ): Effect.Effect<MediaTranscription, unknown> {
    const { contentBillingWorkflow, services, storage } = this.deps;
    return Effect.gen({ self: this }, function* () {
      const order = yield* attemptSync(() => readOrder(payload, userId));
      const limit = { maxDurationSeconds: order.maxDurationSeconds };
      // The stated duration is paid in full before the provider is called,
      // and the provider stops transcribing there. Concurrent requests can't
      // spend past the balance and no transcript is left partly unpaid.
      // Outside the error mapping below: it would strip the credits error code.
      yield* attempt(() =>
        contentBillingWorkflow.chargeUsageBalance({
          userId: order.userId,
          usageMicros: order.usageMicros,
          action: "transcribe-media",
        }),
      );

      return yield* Effect.gen({ self: this }, function* () {
        const result = yield* attempt(() =>
          order.audioUrl
            ? services.assemblyAI.transcribeAudioFile(order.audioUrl, limit)
            : services.assemblyAI.transcribeAudioBuffer(
                Buffer.from(order.audioBase64!, "base64"),
                limit,
              ),
        );
        if (!result) {
          return yield* Effect.fail(
            new Error("Transcription failed: No result returned"),
          );
        }
        const now = this.deps.getServerTimestamp();
        const transcription = {
          id: generateUUID(),
          created_at: now,
          updated_at: now,
          transcript: result.transcript,
          transcriptText: result.transcriptText,
          metadata: payload.metadata!,
          identifiers: payload.identifiers || [],
        };
        yield* databaseStep(() =>
          storage.mediaTranscriptions.saveTranscription(transcription),
        );
        return transcription;
      }).pipe(
        Effect.catch((error) => {
          services.logger.error("Video transcription failed", { error });
          return Effect.fail(
            new Error(
              `Transcription failed: ${error instanceof Error ? error.message : "Unknown error"}`,
            ),
          );
        }),
      );
    }).pipe(Effect.uninterruptible);
  }
}
