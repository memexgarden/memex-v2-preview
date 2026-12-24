import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { LogicWithRPC } from "@/features/core/utils/rpc/logic-with-rpc";
import type {
  MediaTranscriptionBackgroundEvent,
  MediaTranscriptionBackgroundRemoteInterface,
  MediaTranscriptionBackgroundState,
} from "./types";
import type { BackgroundModuleDeps } from "@/features/core/live/background-worker/common";
import {
  VideoMetadata,
  MediaTranscription,
} from "@app/common/features/media-transcription/types";
import type {
  ProcessVoiceInputRequest,
  ProcessVoiceInputResult,
} from "@app/common/features/voice-input/types";
import {
  ContentEntity,
  TranscribedMediaContentEntity,
} from "@app/common/features/page-interactions/types";
import { deductUsageBalance } from "@/features/media-transcription/utils/deduct-usage-balance";
import { getTranscriptionUsageMicrosForDurationSeconds } from "@app/common/features/core/utils/billing/transcription-billing";

export type Deps = BackgroundModuleDeps;

const transcriptionStep = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export class MediaTranscriptionBackgroundLogic extends LogicWithRPC<
  Deps,
  MediaTranscriptionBackgroundState,
  MediaTranscriptionBackgroundEvent,
  MediaTranscriptionBackgroundRemoteInterface
> {
  remoteInterface: MediaTranscriptionBackgroundRemoteInterface =
    this.createRemoteInterface({
      events: this.events,
      // The module owns submitted commands after the caller disconnects.
      transcribeMedia: (...args) => this.transcribeMedia(...args),
      processVoiceInput: (input) => this.processVoiceInput(input),
      findExistingTranscription: this.findExistingTranscription,
    });

  constructor(deps: Deps) {
    super({ deps, initialState: {} });
  }

  // A submitted transcription has no signal, so its result is always saved.
  transcribeMedia(
    audioBase64: string | null,
    metadata: VideoMetadata,
    identifiers: string[],
    audioUrl?: string,
  ): Promise<MediaTranscription> {
    return runBoundaryEffect(
      Effect.gen({ self: this }, function* () {
        const result = yield* transcriptionStep(() =>
          this.deps.services.cloudFunctions.call<MediaTranscription>(
            "transcribe-media",
            {
              audioBase64,
              audioUrl,
              metadata,
              identifiers,
            },
          ),
        );

        // The transcribe-media handler charged for this result.
        yield* this.ensureContentEntity({
          transcription: result,
          chargeForExistingTranscript: false,
        });

        return result;
      }).pipe(
        Effect.tapError((error) =>
          Effect.sync(() =>
            this.deps.services.logger.error("Video transcription failed", {
              error,
            }),
          ),
        ),
      ),
    );
  }

  async processVoiceInput(
    input: ProcessVoiceInputRequest,
  ): Promise<ProcessVoiceInputResult> {
    return this.deps.services.cloudFunctions.call<ProcessVoiceInputResult>(
      "process-voice-input",
      { ...input },
    );
  }

  findExistingTranscription(
    identifiers: string[],
  ): Promise<MediaTranscription | null> {
    return this.withRpcReadEffect((signal) =>
      Effect.gen({ self: this }, function* () {
        const results = yield* transcriptionStep(() =>
          this.deps.storage.mediaTranscription.findTranscriptionByIdentifiers(
            identifiers,
            { signal },
          ),
        ).pipe(
          Effect.catch((error) => {
            if (signal.aborted) return Effect.fail(signal.reason);
            this.deps.services.errorHandling.captureError(error, {
              context: "MediaTranscriptionBackground.findExistingTranscription",
              errorClass: "red",
            });
            return Effect.fail(error);
          }),
        );
        if (signal.aborted) {
          return yield* Effect.fail(signal.reason);
        }

        const transcription = results[0];
        if (!transcription) {
          return null;
        }

        // From here the signal has no effect. The save must finish.
        yield* this.ensureContentEntity({
          transcription,
          chargeForExistingTranscript: true,
        });

        return transcription;
      }),
    );
  }

  private ensureContentEntity({
    transcription,
    chargeForExistingTranscript,
  }: {
    transcription: MediaTranscription;
    chargeForExistingTranscript: boolean;
  }): Effect.Effect<void, unknown> {
    const { services, storage } = this.deps;
    return Effect.gen(function* () {
      const user = yield* transcriptionStep(() =>
        services.auth.getCurrentUser(),
      );
      const userId = user?.uid ?? "";
      if (!userId) {
        return yield* Effect.fail(new Error("User not authenticated"));
      }
      const existingInUserStore = yield* transcriptionStep(() =>
        storage.pageInteractions.getContentEntityByExternalId(
          transcription.id,
          userId,
        ),
      );

      if (existingInUserStore) {
        return;
      }

      const duration = transcription.metadata.duration || 0;
      const usageMicros =
        getTranscriptionUsageMicrosForDurationSeconds(duration);

      if (chargeForExistingTranscript && usageMicros > 0) {
        const usageResult = yield* transcriptionStep(() =>
          deductUsageBalance(storage.user, {
            userId,
            usageMicros,
            now: Date.now(),
            metadata: {
              action: "media_transcription",
              details: {
                transcriptionId: transcription.id,
                duration,
                identifiers: transcription.identifiers,
              },
            },
          }),
        );

        if (!usageResult.success) {
          return yield* Effect.fail(
            new Error("Insufficient Usage balance for transcription"),
          );
        }
      }

      const data: Omit<
        TranscribedMediaContentEntity,
        "created_at" | "updated_at"
      > = {
        id: transcription.id,
        type: "transcribedMedia",
        metadata: transcription.metadata,
        identifiers: transcription.identifiers,
        tag_ids: [],
      };
      yield* transcriptionStep(() =>
        services.cloudFunctions.callFunction("save-content-entity", {
          data: data as ContentEntity,
        }),
      );
    });
  }
}
