import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  ProcessVoiceInputRequest,
  ProcessVoiceInputResult,
} from "@app/common/features/voice-input/types";
import { DEFAULT_VOICE_CLEANUP_PROMPT } from "@app/common/features/voice-input/utils/constants";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptSync } from "../../core/utils/attempt";
import type { VoiceInputWorkflow } from "../types";

function extractTranscript(response: {
  text?: string;
  segments?: Array<{ text: string }>;
  provider_error?: { message: string };
}): string {
  if (response.provider_error?.message) {
    throw new Error(response.provider_error.message);
  }

  const transcript =
    response.text?.trim() ??
    response.segments
      ?.map((segment) => segment.text.trim())
      .filter(Boolean)
      .join(" ")
      .trim();

  if (!transcript) {
    throw new Error("No speech was detected in the recording.");
  }

  return transcript;
}

type VoiceInputLogicDeps = {
  services: Pick<FunctionHandlerDeps["services"], "mediaTranscription">;
  executeProviderRuntimeTask: FunctionHandlerDeps["aiRuntimeWorkflow"]["executeProviderRuntimeTask"];
};

export class VoiceInputLogic
  extends Logic<VoiceInputLogicDeps, Record<string, never>>
  implements VoiceInputWorkflow
{
  constructor(deps: VoiceInputLogicDeps) {
    super({ deps, initialState: {} });
  }

  processVoiceInput(
    input: ProcessVoiceInputRequest,
    userId: string | null,
  ): Effect.Effect<ProcessVoiceInputResult, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (!input.audioBase64.trim()) {
        return yield* Effect.fail(new Error("Voice recording is empty."));
      }
      if (!input.mimeType.startsWith("audio/")) {
        return yield* Effect.fail(
          new Error("Voice recording must be an audio file."),
        );
      }

      const bytes = new Uint8Array(Buffer.from(input.audioBase64, "base64"));
      if (bytes.byteLength === 0) {
        return yield* Effect.fail(new Error("Voice recording is empty."));
      }

      const transcription =
        yield* this.deps.services.mediaTranscription.transcribeMediaBytes({
          bytes,
          mimeType: input.mimeType,
          fileName: "voice-input.webm",
        });
      const transcript = yield* attemptSync(() =>
        extractTranscript(transcription),
      );

      if (!input.cleanup) {
        return { transcript, text: transcript };
      }

      const selectedText = input.selectedText?.trim();
      const cleanupInput = selectedText
        ? `## Spoken refinement instruction\n${transcript}\n\n## Selected text to refine\n${selectedText}`
        : transcript;

      if (!userId) {
        return yield* Effect.fail(
          new Error("Sign in before using AI voice cleanup"),
        );
      }
      const providerResult = yield* attempt(() =>
        this.deps.executeProviderRuntimeTask({
          userId,
          taskKind: "voice_rewrite",
          input: cleanupInput,
          instructionProfile: {
            id: "voice_cleanup",
            version: "1",
            instructions: DEFAULT_VOICE_CLEANUP_PROMPT,
          },
          metadata: {
            userActionId: input.userActionId,
            hasSelectedText: Boolean(selectedText),
          },
        }),
      );
      const cleanedText = providerResult.outputText!;

      return {
        transcript,
        text: cleanedText.trim() || transcript,
      };
    });
  }
}
