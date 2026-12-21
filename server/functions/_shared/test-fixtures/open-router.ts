/// <reference lib="deno.ns" />
import type {
    OpenRouterChatOptions,
    OpenRouterMessage,
    SearchRewriteResult,
    OpenRouterUsageMetadata,
    ChatSearchNeedDecision,
} from '../vendored/server-src/features/open-router/services/index.ts'
import {
    loadFixtureBundle,
    type OpenRouterFixtureBundle,
} from './fixture-bundles.ts'

const ZERO_USAGE: OpenRouterUsageMetadata = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    total_cost: 0,
}

export type EdgeOpenRouterService = {
    hasApiKey(): boolean
    chat(options: OpenRouterChatOptions): Promise<{
        content: string
        usage?: OpenRouterUsageMetadata
        reasoning?: boolean
    }>
    streamChat(
        options: OpenRouterChatOptions,
    ): AsyncGenerator<string, OpenRouterUsageMetadata | undefined, unknown>
    listModels(options?: { apiKey?: string; signal?: AbortSignal }): Promise<
        Array<{
            id: string
            name: string
            inputPricePerMillion: number
            outputPricePerMillion: number
        }>
    >
    generateEmbedding(text: string): Promise<number[]>
    evaluateChatSearchNeed(input: {
        question: string
        recentMessages: Array<{ role: string; content: string }>
        existingReferenceCount: number
    }): Promise<ChatSearchNeedDecision>
    planChatSearchQueries(query: string): Promise<string[]>
    rewriteSearchQuery(query: string): Promise<SearchRewriteResult>
    translateQuery(query: string): Promise<string>
}

type RerankCandidate = {
    id: string
    searchableText: string
}

function normalizeInput(value: string): string {
    return value.replace(/\r\n?/g, '\n').trim()
}

function buildEmbeddingLookupCandidates(normalizedText: string): string[] {
    const candidates = new Set([normalizedText])
    const trailingTimestampMatch = normalizedText.match(
        /^(.*?)(?:\s+\d{10,})$/u,
    )
    if (trailingTimestampMatch?.[1]) {
        candidates.add(normalizeInput(trailingTimestampMatch[1]))
    }

    return [...candidates]
}

function createDeterministicEmbedding(text: string): number[] {
    const normalized = text.trim()
    return Array.from({ length: 1536 }, (_unused, index) => {
        const code =
            normalized.charCodeAt(index % Math.max(normalized.length, 1)) || 0
        return ((code % 255) / 255) * 2 - 1
    })
}

function normalizeLocalChatText(text: string, maxLength: number): string {
    return text.replace(/\s+/g, ' ').trim().slice(0, maxLength)
}

function extractLocalSummaryInput(prompt: string): string | null {
    const summaryMarker = 'Text:\n'
    const discoveryMarker = 'Summary to condense:\n'

    if (prompt.includes(summaryMarker)) {
        return prompt.split(summaryMarker).pop()?.trim() ?? null
    }
    if (prompt.includes(discoveryMarker)) {
        return prompt.split(discoveryMarker).pop()?.trim() ?? null
    }
    return null
}

function findRecordedQueryRewrite(
    bundle: OpenRouterFixtureBundle,
    normalizedQuery: string,
) {
    return bundle.queryRewrites.find(
        (candidate) => normalizeInput(candidate.query) === normalizedQuery,
    )
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function tokenizeSearchText(value: string): string[] {
    return normalizeInput(value)
        .toLowerCase()
        .split(/[^a-z0-9]+/u)
        .filter((token) => token.length > 2)
}

function candidateMatchesRerankText(
    candidate: RerankCandidate,
    matchText: string,
): boolean {
    const normalizedCandidate = normalizeInput(
        candidate.searchableText,
    ).toLowerCase()
    const normalizedMatchText = normalizeInput(matchText).toLowerCase()

    if (normalizedCandidate.includes(normalizedMatchText)) {
        return true
    }

    const matchTokens = tokenizeSearchText(matchText)
    return (
        matchTokens.length > 0 &&
        matchTokens.every((token) => normalizedCandidate.includes(token))
    )
}

function extractTextParts(message: OpenRouterMessage): string[] {
    if (typeof message.content === 'string') {
        return [message.content]
    }

    if (!Array.isArray(message.content)) {
        return []
    }

    return message.content
        .filter(
            (part): part is { type: 'text'; text: string } =>
                part != null &&
                typeof part === 'object' &&
                'type' in part &&
                part.type === 'text' &&
                typeof part.text === 'string',
        )
        .map((part) => part.text)
}

function getLastUserMessage(messages: OpenRouterMessage[]): OpenRouterMessage {
    const userMessage = messages
        .toReversed()
        .find((message) => message.role === 'user')

    if (!userMessage) {
        throw new Error(
            'Fixture OpenRouter request did not include a user message',
        )
    }

    return userMessage
}

function resolveThreadTitle(
    bundle: OpenRouterFixtureBundle,
    userPrompt: string,
): string | null {
    const normalizedPrompt = normalizeInput(userPrompt)
    for (const candidate of bundle.threadTitles) {
        if (
            normalizedPrompt.startsWith(normalizeInput(candidate.promptPrefix))
        ) {
            return candidate.output
        }
    }
    return null
}

function parseRerankPayload(userPrompt: string): {
    query: string
    candidates: RerankCandidate[]
} {
    const match = userPrompt.match(
        /^Original query:\n([\s\S]*?)\n\nCandidates:\n([\s\S]+)$/u,
    )
    if (!match) {
        throw new Error('Failed to parse rerank fixture prompt payload')
    }

    const parsedCandidates = JSON.parse(match[2]) as unknown
    if (!Array.isArray(parsedCandidates)) {
        throw new Error('Rerank candidates payload was not an array')
    }

    const candidates = parsedCandidates.map((candidate) => {
        if (
            !candidate ||
            typeof candidate !== 'object' ||
            typeof (candidate as { id?: unknown }).id !== 'string' ||
            typeof (candidate as { searchableText?: unknown })
                .searchableText !== 'string'
        ) {
            throw new Error('Invalid rerank candidate payload')
        }

        return {
            id: (candidate as { id: string }).id,
            searchableText: (candidate as { searchableText: string })
                .searchableText,
        }
    })

    return {
        query: normalizeInput(match[1]),
        candidates,
    }
}

function buildRerankResponse(
    bundle: OpenRouterFixtureBundle,
    userPrompt: string,
): string {
    const { query, candidates } = parseRerankPayload(userPrompt)
    if (query !== normalizeInput(bundle.rerank.originalQuery)) {
        throw new Error(
            `[fixture-bundle:${bundle.id}] Unexpected rerank query: ${query}`,
        )
    }

    const rankedIds: string[] = []
    const seenIds = new Set<string>()

    for (const matchText of bundle.rerank.rankedMatchOrder) {
        const matchedCandidate = candidates.find(
            (candidate) =>
                !seenIds.has(candidate.id) &&
                candidateMatchesRerankText(candidate, matchText),
        )

        if (!matchedCandidate) {
            continue
        }

        rankedIds.push(matchedCandidate.id)
        seenIds.add(matchedCandidate.id)
    }

    for (const candidate of candidates) {
        if (seenIds.has(candidate.id)) {
            continue
        }
        rankedIds.push(candidate.id)
    }

    return JSON.stringify({ rankedIds })
}

function extractMatchingRefIds(
    referenceEntries: string[],
    keywords: string[],
): number[] {
    const keywordPattern = new RegExp(
        keywords.map(escapeRegExp).join('|'),
        'iu',
    )

    return referenceEntries
        .filter((entry) => keywordPattern.test(entry))
        .flatMap((entry) =>
            Array.from(entry.matchAll(/^\s*-\s*\{\{ref-(\d+)\}\}/gmu)).map(
                (match) => Number(match[1]),
            ),
        )
        .filter((refId) => Number.isFinite(refId))
}

function extractReferenceBlocks(textParts: string[]): string[] {
    return textParts.flatMap((part) =>
        part
            .split(/(?=^\s*-\s*\{\{ref-\d+\}\})/gmu)
            .map((entry) => entry.trim())
            .filter((entry) => entry.includes('{{ref-')),
    )
}

function buildAssistantResponse(
    bundle: OpenRouterFixtureBundle,
    messages: OpenRouterMessage[],
): string {
    const userMessage = getLastUserMessage(messages)
    const textParts = extractTextParts(userMessage)
    const referenceEntries = extractReferenceBlocks(textParts)

    if (referenceEntries.length === 0) {
        throw new Error(
            `[fixture-bundle:${bundle.id}] No reference entries found in assistant request`,
        )
    }

    const iranRefIds = extractMatchingRefIds(
        referenceEntries,
        bundle.assistant.iranKeywords,
    )
    const biotechRefIds = new Set(
        extractMatchingRefIds(
            referenceEntries,
            bundle.assistant.biotechKeywords,
        ),
    )
    if (iranRefIds.length === 0) {
        throw new Error(
            `[fixture-bundle:${bundle.id}] No Iran reference ids found in assistant request`,
        )
    }

    const citations = iranRefIds
        .filter((refId) => !biotechRefIds.has(refId))
        .map((refId) => `{{ref-${refId}}}`)
        .join(' ')
    return `${bundle.assistant.baseResponse} ${citations}`.trim()
}

export function createFixtureOpenRouterService(params: {
    bundleId: string
}): EdgeOpenRouterService {
    const loadBundle = () => loadFixtureBundle(params.bundleId)

    return {
        hasApiKey(): boolean {
            return true
        },

        async chat(options: OpenRouterChatOptions): Promise<{
            content: string
            usage?: OpenRouterUsageMetadata
            reasoning?: boolean
        }> {
            const bundle = await loadBundle()
            const userPrompt = extractTextParts(
                getLastUserMessage(options.messages),
            ).join('\n')
            const systemPrompt = options.messages.find(
                (message) => message.role === 'system',
            )
            const systemText = systemPrompt
                ? extractTextParts(systemPrompt).join('\n')
                : ''

            if (systemText.includes('You are a search reranking engine.')) {
                return {
                    content: buildRerankResponse(bundle, userPrompt),
                    usage: ZERO_USAGE,
                }
            }

            const threadTitle = resolveThreadTitle(bundle, userPrompt)
            if (threadTitle) {
                return {
                    content: threadTitle,
                    usage: ZERO_USAGE,
                }
            }

            const summaryInput = extractLocalSummaryInput(userPrompt)
            if (summaryInput) {
                const maxLength = userPrompt.includes('Summary to condense:\n')
                    ? 500
                    : 1200
                return {
                    content: normalizeLocalChatText(summaryInput, maxLength),
                    usage: ZERO_USAGE,
                }
            }

            throw new Error(
                `[fixture-bundle:${bundle.id}] Unsupported chat prompt for model ${options.model}`,
            )
        },

        async *streamChat(
            options: OpenRouterChatOptions,
        ): AsyncGenerator<
            string,
            OpenRouterUsageMetadata | undefined,
            unknown
        > {
            const bundle = await loadBundle()
            const userPrompt = extractTextParts(
                getLastUserMessage(options.messages),
            ).join('\n')
            if (
                bundle.assistant.failurePromptMarker &&
                userPrompt.includes(bundle.assistant.failurePromptMarker)
            ) {
                for (const chunk of bundle.assistant.failureChunks ?? []) {
                    yield chunk
                }
                throw new Error(
                    `[fixture-bundle:${bundle.id}] Deterministic stream failure`,
                )
            }
            if (bundle.assistant.streamChunks) {
                for (const chunk of bundle.assistant.streamChunks) {
                    yield chunk
                }
                return ZERO_USAGE
            }
            yield buildAssistantResponse(bundle, options.messages)
            return ZERO_USAGE
        },

        async openChatStream(options: OpenRouterChatOptions) {
            return this.streamChat(options)
        },

        async listModels() {
            return []
        },

        async generateEmbedding(text: string): Promise<number[]> {
            const bundle = await loadBundle()
            const normalizedText = normalizeInput(text)
            const candidates = buildEmbeddingLookupCandidates(normalizedText)
            const match = bundle.embeddings.find((candidate) =>
                candidates.includes(normalizeInput(candidate.input)),
            )

            if (match) {
                return match.vector
            }

            const deterministicInputs = new Set(
                (bundle.deterministicEmbeddingInputs ?? []).map((input) =>
                    normalizeInput(input),
                ),
            )
            if (
                candidates.some((candidate) =>
                    deterministicInputs.has(candidate),
                )
            ) {
                return createDeterministicEmbedding(text)
            }

            throw new Error(
                `[fixture-bundle:${bundle.id}] Missing recorded embedding for input: ${normalizedText.slice(0, 160)}`,
            )
        },

        async evaluateChatSearchNeed(input: {
            existingReferenceCount: number
        }): Promise<ChatSearchNeedDecision> {
            const bundle = await loadBundle()
            return {
                action:
                    bundle.assistant.searchDecision ??
                    (input.existingReferenceCount > 0
                        ? 'reuse-existing'
                        : 'search'),
            }
        },

        async planChatSearchQueries(query: string): Promise<string[]> {
            const normalizedQuery = normalizeInput(query)
            return normalizedQuery.length > 0 ? [normalizedQuery] : []
        },

        async rewriteSearchQuery(query: string): Promise<SearchRewriteResult> {
            const bundle = await loadBundle()
            const normalizedQuery = normalizeInput(query)
            const recordedRewrite = findRecordedQueryRewrite(
                bundle,
                normalizedQuery,
            )

            return {
                embeddingQuery:
                    recordedRewrite != null
                        ? normalizeInput(recordedRewrite.output)
                        : normalizedQuery,
                detectedContentTypes: [],
            }
        },

        async translateQuery(query: string): Promise<string> {
            const bundle = await loadBundle()
            const normalizedQuery = normalizeInput(query)
            const match = findRecordedQueryRewrite(bundle, normalizedQuery)

            if (!match) {
                throw new Error(
                    `[fixture-bundle:${bundle.id}] Missing recorded query rewrite for query: ${normalizedQuery}`,
                )
            }

            return match.output
        },
    }
}
