import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import {
  OpenRouterApiError,
  type OpenRouterBillingContext,
  type OpenRouterServiceInterface,
} from "~/features/open-router/types";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import { chat } from "../utils/bot-effects";
import {
  createFallbackCommand,
  parseCommandResponse,
  type DetectedMentionCommand,
} from "../utils/detect-mention-intent";

const COMMAND_PARSER_MODEL = "qwen/qwen3.5-flash-02-23";

export class TwitterBotMentionCommandLogic extends Logic<
  { openRouter: OpenRouterServiceInterface },
  Record<string, never>
> {
  constructor(deps: { openRouter: OpenRouterServiceInterface }) {
    super({ deps, initialState: {} });
  }

  execute(params: {
    text: string;
    billingContext: OpenRouterBillingContext;
  }): Effect.Effect<DetectedMentionCommand, Error> {
    const { text, billingContext } = params;
    const fallbackCommand = createFallbackCommand(text);
    if (fallbackCommand.intent !== "ignored") {
      return Effect.succeed(fallbackCommand);
    }

    return chat(
      this.deps.openRouter,
      {
        model: createOpenRouterChatModelConfig(COMMAND_PARSER_MODEL),
        messages: [
          {
            role: "system",
            content: `Parse a Twitter mention command for a bot.

Return ONLY valid JSON with this shape:
{"intent":"transcript"|"summary"|"chapters"|"ignored","language":"en"}

Rules:
- "intent" must be "transcript" for transcript/transcribe requests.
- "intent" must be "transcript" for translate/translation requests.
- "intent" must be "summary" for summarize/tldr requests.
- "intent" must be "chapters" for chapters/chapterize/timestamps requests.
- "intent" must be "ignored" if no supported command is requested.
- "language" should be an ISO 639-1 code in lowercase when possible, like "en", "fr", "ar".
- If you are unsure of the ISO code, return the English language name instead.
- Default "language" to "en" when the user does not request another language.
- Detect the requested output language from the command text.
- Ignore @mentions and filler words.
- Return JSON only. No markdown or prose.`,
          },
          {
            role: "user",
            content: text,
          },
        ],
        billingContext,
      },
      (content) => parseCommandResponse(text, content),
    ).pipe(
      Effect.mapError(
        (error) =>
          new Error(
            error instanceof OpenRouterApiError
              ? `The command model failed with status ${error.status}`
              : "The command model failed",
          ),
      ),
    );
  }
}
