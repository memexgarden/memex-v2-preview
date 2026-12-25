import type { Effect } from "effect";
import type { MediaTranscription } from "@app/common/features/media-transcription/types";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type { TranscribeMediaInput } from "../types";

export function transcribeMedia(
  payload: TranscribeMediaInput,
  deps: FunctionHandlerDeps,
): Effect.Effect<MediaTranscription, unknown> {
  return deps.transcriptionsWorkflow.transcribeMedia(payload, deps.userId);
}

export const transcribeMediaOptions: FunctionHandlerOptions = {
  requiresAuth: true,
};
