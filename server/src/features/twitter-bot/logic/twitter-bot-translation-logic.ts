import { Effect } from "effect";
import { Logic } from "@app/common/features/core/logic/logic";
import type {
  TranslateRepliesInput,
  TranslateTranscriptBlockGroupsInput,
} from "./types";
import type {
  OpenRouterBillingContext,
  OpenRouterServiceInterface,
} from "~/features/open-router/types";
import { createOpenRouterChatModelConfig } from "~/features/core/utils/open-router-model-config";
import { mapReadsWithConcurrencyEffect } from "~/features/core/utils/map-with-concurrency";
import { chat } from "../utils/bot-effects";
import { TwitterBotTranslationError } from "../utils/twitter-bot-translation-error";
import { normalizeOutputLanguage } from "../utils/detect-mention-intent";
import type { TranscriptReplyBlockGroup } from "../utils/build-transcript-replies";

const TRANSLATION_MODEL = "qwen/qwen3.5-flash-02-23";
const TRANSLATION_CONCURRENCY = 50;
const LANGUAGE_ALIAS_TO_ISO: Record<string, string> = {
  ar: "ar",
  arabic: "ar",
  de: "de",
  german: "de",
  en: "en",
  eng: "en",
  english: "en",
  es: "es",
  espanol: "es",
  french: "fr",
  fr: "fr",
  hi: "hi",
  hindi: "hi",
  id: "id",
  indonesian: "id",
  italian: "it",
  it: "it",
  ja: "ja",
  japanese: "ja",
  ko: "ko",
  korean: "ko",
  nl: "nl",
  dutch: "nl",
  pl: "pl",
  polish: "pl",
  portuguese: "pt",
  pt: "pt",
  ru: "ru",
  russian: "ru",
  tr: "tr",
  turkish: "tr",
  vi: "vi",
  vietnamese: "vi",
  zh: "zh",
  chinese: "zh",
  mandarin: "zh",
};

function isEnglishLanguage(value: string): boolean {
  return /^(english|eng|en)$/i.test(value.trim());
}

function normalizeLanguageIsoCode(
  value: string | null | undefined,
): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim().toLowerCase().replace(/_/g, "-");
  if (!normalized) {
    return null;
  }

  const directMatch = LANGUAGE_ALIAS_TO_ISO[normalized];
  if (directMatch) {
    return directMatch;
  }

  const baseLanguage = normalized.split("-")[0];
  if (!baseLanguage) {
    return null;
  }

  const baseMatch = LANGUAGE_ALIAS_TO_ISO[baseLanguage];
  if (baseMatch) {
    return baseMatch;
  }

  return /^[a-z]{2,3}$/.test(baseLanguage) ? baseLanguage : null;
}

const REPLY_INSTRUCTIONS = `Translate the provided Twitter bot reply into the requested language.

Rules:
- Return plain text only.
- Preserve all timestamps exactly as written.
- Preserve line breaks, URLs, @handles, and hashtags exactly.
- Do not add commentary or extra lines.
- Keep the overall structure unchanged.
- Translate everything else into the requested language.`;
const TRANSCRIPT_BLOCK_INSTRUCTIONS = `Translate the provided transcript block into the requested language.

Rules:
- Return plain text only.
- Preserve the meaning and level of detail.
- Do not add commentary or extra lines.
- Do not summarize or shorten the text.`;

function translate(params: {
  instructions: string;
  label: "Reply" | "Text";
  text: string;
  targetLanguage: string;
  openRouter: OpenRouterServiceInterface;
  billingContext: OpenRouterBillingContext;
}): Effect.Effect<string, TwitterBotTranslationError> {
  return chat(
    params.openRouter,
    {
      model: createOpenRouterChatModelConfig(TRANSLATION_MODEL),
      messages: [
        { role: "system", content: params.instructions },
        {
          role: "user",
          content: `Target language: ${params.targetLanguage}\n\n${params.label}:\n${params.text}`,
        },
      ],
      billingContext: params.billingContext,
    },
    (translated) => translated || params.text,
  ).pipe(Effect.mapError((error) => new TwitterBotTranslationError(error)));
}

function translateRepliesIfNeeded(
  params: TranslateRepliesInput & { openRouter: OpenRouterServiceInterface },
): Effect.Effect<string[], TwitterBotTranslationError> {
  const outputLanguage = normalizeOutputLanguage(params.outputLanguage);
  const outputLanguageCode = normalizeLanguageIsoCode(outputLanguage);
  const sourceLanguageCode = normalizeLanguageIsoCode(params.sourceLanguage);

  if (
    sourceLanguageCode != null
      ? sourceLanguageCode === outputLanguageCode
      : isEnglishLanguage(outputLanguage)
  ) {
    return Effect.succeed(params.replies);
  }

  return mapReadsWithConcurrencyEffect({
    items: params.replies,
    concurrency: TRANSLATION_CONCURRENCY,
    mapper: (reply) =>
      translate({
        instructions: REPLY_INSTRUCTIONS,
        label: "Reply",
        text: reply,
        targetLanguage: outputLanguage,
        openRouter: params.openRouter,
        billingContext: params.billingContext,
      }),
  });
}

function translateTranscriptBlockGroupsIfNeeded(
  params: TranslateTranscriptBlockGroupsInput & {
    openRouter: OpenRouterServiceInterface;
  },
): Effect.Effect<TranscriptReplyBlockGroup[], TwitterBotTranslationError> {
  const outputLanguage = normalizeOutputLanguage(params.outputLanguage);
  const outputLanguageCode = normalizeLanguageIsoCode(outputLanguage);
  const hasSourceLanguageMetadata =
    params.sourceLanguageByVideoIndex != null &&
    Object.keys(params.sourceLanguageByVideoIndex).length > 0;

  if (!hasSourceLanguageMetadata && isEnglishLanguage(outputLanguage)) {
    return Effect.succeed(params.blockGroups);
  }

  const flatBlocks = params.blockGroups.flatMap((group) =>
    group.blocks.map((block) => {
      const sourceLanguageCode = normalizeLanguageIsoCode(
        params.sourceLanguageByVideoIndex?.[group.videoIndex],
      );

      const shouldTranslate =
        outputLanguageCode == null
          ? !isEnglishLanguage(outputLanguage)
          : sourceLanguageCode == null
            ? hasSourceLanguageMetadata
              ? true
              : !isEnglishLanguage(outputLanguage)
            : sourceLanguageCode !== outputLanguageCode;

      return {
        videoIndex: group.videoIndex,
        timestamp: block.timestamp,
        text: block.text,
        speakerName: block.speakerName,
        shouldTranslate,
      };
    }),
  );

  if (!flatBlocks.some((block) => block.shouldTranslate)) {
    return Effect.succeed(params.blockGroups);
  }

  return mapReadsWithConcurrencyEffect({
    items: flatBlocks,
    concurrency: TRANSLATION_CONCURRENCY,
    mapper: (block) =>
      block.shouldTranslate
        ? translate({
            instructions: TRANSCRIPT_BLOCK_INSTRUCTIONS,
            label: "Text",
            text: block.text,
            targetLanguage: outputLanguage,
            openRouter: params.openRouter,
            billingContext: params.billingContext,
          }).pipe(Effect.map((text) => ({ ...block, text })))
        : Effect.succeed(block),
  }).pipe(
    Effect.map((translatedBlocks) => {
      const groupedByVideoIndex = new Map<number, TranscriptReplyBlockGroup>();
      for (const group of params.blockGroups) {
        groupedByVideoIndex.set(group.videoIndex, {
          videoIndex: group.videoIndex,
          blocks: [],
        });
      }

      for (const block of translatedBlocks) {
        groupedByVideoIndex.get(block.videoIndex)?.blocks.push({
          timestamp: block.timestamp,
          text: block.text,
          ...(block.speakerName ? { speakerName: block.speakerName } : {}),
        });
      }

      return params.blockGroups.flatMap((group) => {
        const translatedGroup = groupedByVideoIndex.get(group.videoIndex);
        if (!translatedGroup || translatedGroup.blocks.length === 0) {
          return [];
        }

        return [translatedGroup];
      });
    }),
  );
}

export class TwitterBotTranslationLogic extends Logic<
  { openRouter: OpenRouterServiceInterface },
  Record<string, never>
> {
  constructor(deps: { openRouter: OpenRouterServiceInterface }) {
    super({ deps, initialState: {} });
  }

  translateReplies(
    params: TranslateRepliesInput,
  ): Effect.Effect<string[], TwitterBotTranslationError> {
    return translateRepliesIfNeeded({
      ...params,
      openRouter: this.deps.openRouter,
    });
  }

  translateTranscriptBlockGroups(
    params: TranslateTranscriptBlockGroupsInput,
  ): Effect.Effect<TranscriptReplyBlockGroup[], TwitterBotTranslationError> {
    return translateTranscriptBlockGroupsIfNeeded({
      ...params,
      openRouter: this.deps.openRouter,
    });
  }
}
