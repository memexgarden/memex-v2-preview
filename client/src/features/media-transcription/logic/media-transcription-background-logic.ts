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

        yield* this.ensureContentEntity(result);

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

  private ensureContentEntity(
    transcription: MediaTranscription,
  ): Effect.Effect<void, unknown> {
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
