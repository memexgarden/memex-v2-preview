import type {
    TranslateRepliesInput,
    TranslateTranscriptBlockGroupsInput,
} from './types'
import type {
    OpenRouterBillingContext,
    OpenRouterServiceInterface,
} from '~/features/open-router/types'
import { createOpenRouterChatModelConfig } from '~/utils/open-router-model-config'
import { normalizeOutputLanguage } from '../utils/detect-mention-intent'
import type { TranscriptReplyBlockGroup } from '../utils/build-transcript-replies'

const TRANSLATION_MODEL = 'qwen/qwen3.5-flash-02-23'
const TRANSCRIPT_BLOCK_TRANSLATION_CONCURRENCY = 50
const LANGUAGE_ALIAS_TO_ISO: Record<string, string> = {
    ar: 'ar',
    arabic: 'ar',
    de: 'de',
    german: 'de',
    en: 'en',
    eng: 'en',
    english: 'en',
    es: 'es',
    espanol: 'es',
    french: 'fr',
    fr: 'fr',
    hi: 'hi',
    hindi: 'hi',
    id: 'id',
    indonesian: 'id',
    italian: 'it',
    it: 'it',
    ja: 'ja',
    japanese: 'ja',
    ko: 'ko',
    korean: 'ko',
    nl: 'nl',
    dutch: 'nl',
    pl: 'pl',
    polish: 'pl',
    portuguese: 'pt',
    pt: 'pt',
    ru: 'ru',
    russian: 'ru',
    tr: 'tr',
    turkish: 'tr',
    vi: 'vi',
    vietnamese: 'vi',
    zh: 'zh',
    chinese: 'zh',
    mandarin: 'zh',
}

function isEnglishLanguage(value: string): boolean {
    return /^(english|eng|en)$/i.test(value.trim())
}

function normalizeLanguageIsoCode(
    value: string | null | undefined,
): string | null {
    if (typeof value !== 'string') {
        return null
    }

    const normalized = value.trim().toLowerCase().replace(/_/g, '-')
    if (!normalized) {
        return null
    }

    const directMatch = LANGUAGE_ALIAS_TO_ISO[normalized]
    if (directMatch) {
        return directMatch
    }

    const baseLanguage = normalized.split('-')[0]
    if (!baseLanguage) {
        return null
    }

    const baseMatch = LANGUAGE_ALIAS_TO_ISO[baseLanguage]
    if (baseMatch) {
        return baseMatch
    }

    return /^[a-z]{2,3}$/.test(baseLanguage) ? baseLanguage : null
}

async function translateReply(params: {
    reply: string
    targetLanguage: string
    openRouter: OpenRouterServiceInterface
    billingContext: OpenRouterBillingContext
}): Promise<string> {
    const response = await params.openRouter.chat({
        model: createOpenRouterChatModelConfig(TRANSLATION_MODEL),
        messages: [
            {
                role: 'system',
                content: `Translate the provided Twitter bot reply into the requested language.

Rules:
- Return plain text only.
- Preserve all timestamps exactly as written.
- Preserve line breaks, URLs, @handles, and hashtags exactly.
- Do not add commentary or extra lines.
- Keep the overall structure unchanged.
- Translate everything else into the requested language.`,
            },
            {
                role: 'user',
                content: `Target language: ${params.targetLanguage}\n\nReply:\n${params.reply}`,
            },
        ],
        billingContext: params.billingContext,
    })

    const translated = response.content.trim()
    return translated.length > 0 ? translated : params.reply
}

async function translateText(params: {
    text: string
    targetLanguage: string
    openRouter: OpenRouterServiceInterface
    billingContext: OpenRouterBillingContext
}): Promise<string> {
    const response = await params.openRouter.chat({
        model: createOpenRouterChatModelConfig(TRANSLATION_MODEL),
        messages: [
            {
                role: 'system',
                content: `Translate the provided transcript block into the requested language.

Rules:
- Return plain text only.
- Preserve the meaning and level of detail.
- Do not add commentary or extra lines.
- Do not summarize or shorten the text.`,
            },
            {
                role: 'user',
                content: `Target language: ${params.targetLanguage}\n\nText:\n${params.text}`,
            },
        ],
        billingContext: params.billingContext,
    })

    const translated = response.content.trim()
    return translated.length > 0 ? translated : params.text
}

async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    if (items.length === 0) {
        return []
    }

    const results = Array.from<R>({ length: items.length })
    let nextIndex = 0

    const worker = async () => {
        while (nextIndex < items.length) {
            const currentIndex = nextIndex
            nextIndex += 1
            results[currentIndex] = await mapper(
                items[currentIndex],
                currentIndex,
            )
        }
    }

    const workerCount = Math.min(concurrency, items.length)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))

    return results
}

async function translateRepliesIfNeeded(
    params: TranslateRepliesInput & { openRouter: OpenRouterServiceInterface },
): Promise<string[]> {
    const outputLanguage = normalizeOutputLanguage(params.outputLanguage)
    const outputLanguageCode = normalizeLanguageIsoCode(outputLanguage)
    const sourceLanguageCode = normalizeLanguageIsoCode(params.sourceLanguage)

    if (
        sourceLanguageCode != null
            ? sourceLanguageCode === outputLanguageCode
            : isEnglishLanguage(outputLanguage)
    ) {
        return params.replies
    }

    try {
        return await Promise.all(
            params.replies.map((reply) =>
                translateReply({
                    reply,
                    targetLanguage: outputLanguage,
                    openRouter: params.openRouter,
                    billingContext: params.billingContext,
                }),
            ),
        )
    } catch {
        return params.replies
    }
}

async function translateTranscriptBlockGroupsIfNeeded(
    params: TranslateTranscriptBlockGroupsInput & {
        openRouter: OpenRouterServiceInterface
    },
): Promise<TranscriptReplyBlockGroup[]> {
    const outputLanguage = normalizeOutputLanguage(params.outputLanguage)
    const outputLanguageCode = normalizeLanguageIsoCode(outputLanguage)
    const hasSourceLanguageMetadata =
        params.sourceLanguageByVideoIndex != null &&
        Object.keys(params.sourceLanguageByVideoIndex).length > 0

    if (!hasSourceLanguageMetadata && isEnglishLanguage(outputLanguage)) {
        return params.blockGroups
    }

    const flatBlocks = params.blockGroups.flatMap((group) =>
        group.blocks.map((block) => {
            const sourceLanguageCode = normalizeLanguageIsoCode(
                params.sourceLanguageByVideoIndex?.[group.videoIndex],
            )

            const shouldTranslate =
                outputLanguageCode == null
                    ? !isEnglishLanguage(outputLanguage)
                    : sourceLanguageCode == null
                      ? hasSourceLanguageMetadata
                          ? true
                          : !isEnglishLanguage(outputLanguage)
                      : sourceLanguageCode !== outputLanguageCode

            return {
                videoIndex: group.videoIndex,
                timestamp: block.timestamp,
                text: block.text,
                speakerName: block.speakerName,
                shouldTranslate,
            }
        }),
    )

    if (!flatBlocks.some((block) => block.shouldTranslate)) {
        return params.blockGroups
    }

    try {
        const translatedBlocks = await mapWithConcurrency(
            flatBlocks,
            TRANSCRIPT_BLOCK_TRANSLATION_CONCURRENCY,
            async (block) => ({
                ...block,
                text: block.shouldTranslate
                    ? await translateText({
                          text: block.text,
                          targetLanguage: outputLanguage,
                          openRouter: params.openRouter,
                          billingContext: params.billingContext,
                      })
                    : block.text,
            }),
        )

        const groupedByVideoIndex = new Map<number, TranscriptReplyBlockGroup>()
        for (const group of params.blockGroups) {
            groupedByVideoIndex.set(group.videoIndex, {
                videoIndex: group.videoIndex,
                blocks: [],
            })
        }

        for (const block of translatedBlocks) {
            groupedByVideoIndex.get(block.videoIndex)?.blocks.push({
                timestamp: block.timestamp,
                text: block.text,
                ...(block.speakerName
                    ? { speakerName: block.speakerName }
                    : {}),
            })
        }

        return params.blockGroups.flatMap((group) => {
            const translatedGroup = groupedByVideoIndex.get(group.videoIndex)
            if (!translatedGroup || translatedGroup.blocks.length === 0) {
                return []
            }

            return [translatedGroup]
        })
    } catch {
        return params.blockGroups
    }
}

export class TwitterBotTranslationLogic {
    constructor(private readonly openRouter: OpenRouterServiceInterface) {}

    translateReplies(params: TranslateRepliesInput): Promise<string[]> {
        return translateRepliesIfNeeded({
            ...params,
            openRouter: this.openRouter,
        })
    }

    translateTranscriptBlockGroups(
        params: TranslateTranscriptBlockGroupsInput,
    ): Promise<TranscriptReplyBlockGroup[]> {
        return translateTranscriptBlockGroupsIfNeeded({
            ...params,
            openRouter: this.openRouter,
        })
    }
}
