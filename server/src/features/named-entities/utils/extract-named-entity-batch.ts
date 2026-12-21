import { captureBackendSentryException } from '../../../runtime/core/process-error-handler'
import { NAMED_ENTITY_TAXONOMY_INSTRUCTIONS } from '@app/common/features/named-entities/definition'
import {
    getNamedEntityExtractionCertaintyRank,
    isNamedEntityExtractionCertainty,
    normalizeNamedEntityText,
    type NamedEntityKind,
} from '@app/common/features/named-entities/types'
import { getContentProcessingBillingContext } from '../../../functions/utils/content-processing-billing-context'
import type { BackendServicesModules } from '../../../services/types'
import { createOpenRouterChatModelConfig } from '../../../utils/open-router-model-config'
import type { ExtractedMention, ExtractionUnit } from '../types'

const NAMED_ENTITY_EXTRACTION_MODEL = 'qwen/qwen3.5-flash-02-23'
const EXTRACTION_REQUEST_TIMEOUT_MS = 90_000
const NAMED_ENTITY_EXTRACTION_SYSTEM_PROMPT = [
    'Extract named entity mentions from private user content.',
    'Return only JSON: {"mentions":[{"unitId":"...","mentionText":"...","canonicalNameGuess":"...","kind":"person|organization|location|product|event|work|other","extractionCertainty":"likely|uncertain|unlikely"}]}.',
    ...NAMED_ENTITY_TAXONOMY_INSTRUCTIONS,
    'Mark "likely" when the text clearly names a specific entity, "uncertain" when the mention may be ambiguous but still plausible, and "unlikely" when it looks like a broad topic, common noun, or weak association.',
].join('\n')

const VALID_KINDS = new Set<NamedEntityKind>([
    'person',
    'organization',
    'location',
    'product',
    'event',
    'work',
    'other',
])

function isNamedEntityKind(value: string): value is NamedEntityKind {
    return VALID_KINDS.has(value as NamedEntityKind)
}

export function isNamedEntityExtractionTimeoutError(error: unknown): boolean {
    if (!(error instanceof Error)) {
        return false
    }
    return (
        error.name === 'TimeoutError' || error.message === 'Signal timed out.'
    )
}

export async function extractNamedEntityBatch(params: {
    openRouter: Pick<BackendServicesModules['openRouter'], 'chat'>
    contentType: string
    batch: ExtractionUnit[]
}): Promise<ExtractedMention[]> {
    const response = await params.openRouter.chat({
        model: createOpenRouterChatModelConfig(NAMED_ENTITY_EXTRACTION_MODEL),
        reasoning: false,
        signal: AbortSignal.timeout(EXTRACTION_REQUEST_TIMEOUT_MS),
        responseFormat: { type: 'json_object' },
        messages: [
            {
                role: 'system',
                content: NAMED_ENTITY_EXTRACTION_SYSTEM_PROMPT,
            },
            {
                role: 'user',
                content: JSON.stringify({
                    task: 'named_entity_extraction',
                    contentType: params.contentType,
                    units: params.batch.map((unit) => ({
                        unitId: unit.unitId,
                        text: unit.text,
                    })),
                }),
            },
        ],
        billingContext: getContentProcessingBillingContext({
            processingJobId: crypto.randomUUID(),
        }),
    })
    try {
        return parseExtractionResponse(response.content)
    } catch (error) {
        void captureBackendSentryException(error, {
            context: 'named-entities.extraction.parse-response',
            extras: {
                contentType: params.contentType,
                unitCount: params.batch.length,
            },
        })
        throw error
    }
}

function parseExtractionResponse(content: string): ExtractedMention[] {
    let parsed: { mentions?: unknown } | null
    try {
        parsed = JSON.parse(content) as typeof parsed
    } catch {
        throw new Error('Named entity extraction response is invalid JSON')
    }
    if (!Array.isArray(parsed?.mentions)) {
        throw new Error(
            'Named entity extraction response requires a mentions array',
        )
    }

    return parsed.mentions.flatMap((item): ExtractedMention[] => {
        if (item == null || typeof item !== 'object') {
            return []
        }
        const mention = item as Record<string, unknown>
        const kind: NamedEntityKind =
            typeof mention.kind === 'string' && isNamedEntityKind(mention.kind)
                ? mention.kind
                : 'other'
        const extractionCertainty =
            typeof mention.extractionCertainty === 'string' &&
            isNamedEntityExtractionCertainty(mention.extractionCertainty)
                ? mention.extractionCertainty
                : 'uncertain'
        if (
            typeof mention.unitId !== 'string' ||
            typeof mention.mentionText !== 'string' ||
            mention.mentionText.trim().length === 0 ||
            extractionCertainty === 'unlikely'
        ) {
            return []
        }

        const canonicalNameGuess =
            typeof mention.canonicalNameGuess === 'string' &&
            mention.canonicalNameGuess.trim().length > 0
                ? mention.canonicalNameGuess.trim()
                : mention.mentionText.trim()

        return [
            {
                unitId: mention.unitId,
                mentionText: mention.mentionText.trim(),
                canonicalNameGuess,
                kind,
                extractionCertainty,
            },
        ]
    })
}

export function dedupeNamedEntityMentions(
    mentions: ExtractedMention[],
): ExtractedMention[] {
    const deduped = new Map<string, ExtractedMention>()
    for (const mention of mentions) {
        const key = [
            mention.unitId,
            normalizeNamedEntityText(mention.mentionText),
            mention.kind,
        ].join(':')
        const existing = deduped.get(key)
        if (
            !existing ||
            getNamedEntityExtractionCertaintyRank(mention.extractionCertainty) >
                getNamedEntityExtractionCertaintyRank(
                    existing.extractionCertainty,
                )
        ) {
            deduped.set(key, mention)
        }
    }
    return [...deduped.values()]
}
