import type { OpenRouterMessage } from '@app/common/features/ai-chat/types'
import type { BackendServicesModules } from '../services/types'
import type { BackendDatabaseClient } from '../types/database'
import type {
    OpenRouterChatOptions,
    OpenRouterServiceInterface,
    OpenRouterUsageMetadata,
} from '../features/open-router/services/index'
import fixtureEverythingMemexIranVsBiotech from '../../functions/_shared/test-fixtures/bundles/ai-chat-everything-memex-iran-vs-biotech.json'
import fixtureSendMessageIndexing from '../../functions/_shared/test-fixtures/bundles/ai-chat-send-message-indexing.json'
import fixtureUiE2eAskAi from '../../functions/_shared/test-fixtures/bundles/ui-e2e-ask-ai.json'
import {
    createFallbackTestOpenRouterService,
    createTestBackendServices,
} from '../services/test'

type FixtureEmbeddingRecord = {
    input: string
    vector: number[]
}

type FixtureQueryRewriteRecord = {
    query: string
    output: string
}

type FixtureRerankConfig = {
    originalQuery: string
    rankedMatchOrder: string[]
}

type FixtureThreadTitleRecord = {
    promptPrefix: string
    output: string
}

type FixtureAssistantConfig = {
    baseResponse: string
    iranKeywords: string[]
    biotechKeywords: string[]
    streamChunks?: string[]
    failurePromptMarker?: string
    failureChunks?: string[]
    searchDecision?: 'reuse-existing' | 'search'
}

type OpenRouterFixtureBundle = {
    id: string
    embeddings: FixtureEmbeddingRecord[]
    deterministicEmbeddingInputs?: string[]
    queryRewrites: FixtureQueryRewriteRecord[]
    rerank: FixtureRerankConfig
    threadTitles: FixtureThreadTitleRecord[]
    assistant: FixtureAssistantConfig
}

const ZERO_USAGE: OpenRouterUsageMetadata = {
    prompt_tokens: 0,
    completion_tokens: 0,
    total_tokens: 0,
    total_cost: 0,
}

const FIXTURE_BUNDLES: Record<string, OpenRouterFixtureBundle> = {
    'ai-chat-everything-memex-iran-vs-biotech':
        fixtureEverythingMemexIranVsBiotech as OpenRouterFixtureBundle,
    'ai-chat-send-message-indexing':
        fixtureSendMessageIndexing as OpenRouterFixtureBundle,
    'ui-e2e-ask-ai': fixtureUiE2eAskAi as OpenRouterFixtureBundle,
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
    candidate: { id: string; searchableText: string },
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
                typeof (part as { text?: unknown }).text === 'string',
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
    candidates: Array<{ id: string; searchableText: string }>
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

    return {
        query: normalizeInput(match[1]),
        candidates: parsedCandidates.map((candidate) => {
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
        }),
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

function extractReferenceBlocks(textParts: string[]): string[] {
    return textParts.flatMap((part) =>
        part
            .split(/(?=^\s*-\s*\{\{ref-\d+\}\})/gmu)
            .map((entry) => entry.trim())
            .filter((entry) => entry.includes('{{ref-')),
    )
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

class FixtureOpenRouterService implements OpenRouterServiceInterface {
    constructor(private bundle: OpenRouterFixtureBundle) {}

    hasApiKey(): boolean {
        return true
    }

    async supportsChat() {
        return true
    }

    supportsEmbeddings = async () => true

    async listModels() {
        return []
    }

    async chat(options: OpenRouterChatOptions) {
        const userPrompt = extractTextParts(
            getLastUserMessage(options.messages as OpenRouterMessage[]),
        ).join('\n')
        const systemPrompt = options.messages.find(
            (message) => message.role === 'system',
        )
        const systemText =
            systemPrompt && typeof systemPrompt.content !== 'string'
                ? extractTextParts(systemPrompt as OpenRouterMessage).join('\n')
                : typeof systemPrompt?.content === 'string'
                  ? systemPrompt.content
                  : ''

        if (systemText.includes('You are a search reranking engine.')) {
            return {
                content: buildRerankResponse(this.bundle, userPrompt),
                usage: ZERO_USAGE,
            }
        }

        const threadTitle = resolveThreadTitle(this.bundle, userPrompt)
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
            `[fixture-bundle:${this.bundle.id}] Unsupported chat prompt for model ${options.model.primary}`,
        )
    }

    async *streamChat(options: OpenRouterChatOptions) {
        const userPrompt = extractTextParts(
            getLastUserMessage(options.messages as OpenRouterMessage[]),
        ).join('\n')
        if (
            this.bundle.assistant.failurePromptMarker &&
            userPrompt.includes(this.bundle.assistant.failurePromptMarker)
        ) {
            for (const chunk of this.bundle.assistant.failureChunks ?? []) {
                yield chunk
            }
            throw new Error(
                `[fixture-bundle:${this.bundle.id}] Deterministic stream failure`,
            )
        }
        if (this.bundle.assistant.streamChunks) {
            for (const chunk of this.bundle.assistant.streamChunks) {
                yield chunk
            }
            return ZERO_USAGE
        }
        yield buildAssistantResponse(
            this.bundle,
            options.messages as OpenRouterMessage[],
        )
        return ZERO_USAGE
    }

    async openChatStream(options: OpenRouterChatOptions) {
        return this.streamChat(options)
    }

    async generateEmbedding(text: string): Promise<number[]> {
        const normalizedText = normalizeInput(text)
        const candidates = buildEmbeddingLookupCandidates(normalizedText)
        const match = this.bundle.embeddings.find((candidate) =>
            candidates.includes(normalizeInput(candidate.input)),
        )
        if (match) {
            return match.vector
        }

        const deterministicInputs = new Set(
            (this.bundle.deterministicEmbeddingInputs ?? []).map((input) =>
                normalizeInput(input),
            ),
        )
        if (
            candidates.some((candidate) => deterministicInputs.has(candidate))
        ) {
            return createDeterministicEmbedding(text)
        }

        throw new Error(
            `[fixture-bundle:${this.bundle.id}] Missing recorded embedding for input: ${normalizedText.slice(0, 160)}`,
        )
    }

    async generateEmbeddings(texts: string[]): Promise<number[][]> {
        return Promise.all(texts.map((text) => this.generateEmbedding(text)))
    }

    async generateImageEmbedding(imageUrl: string): Promise<number[]> {
        return createDeterministicEmbedding(imageUrl)
    }

    async evaluateChatSearchNeed(input: {
        question: string
        recentMessages: Array<{ role: string; content: string }>
        existingReferenceCount: number
    }): Promise<{ action: 'reuse-existing' | 'search'; rationale?: string }> {
        return {
            action:
                this.bundle.assistant.searchDecision ??
                (input.existingReferenceCount > 0
                    ? 'reuse-existing'
                    : 'search'),
        }
    }

    async planChatSearchQueries(query: string): Promise<string[]> {
        return [await this.translateQuery(query)]
    }

    async rewriteSearchQuery(query: string) {
        return {
            embeddingQuery: await this.translateQuery(query),
            detectedContentTypes: [],
        }
    }

    async translateQuery(query: string): Promise<string> {
        const normalizedQuery = normalizeInput(query)
        const match = this.bundle.queryRewrites.find(
            (candidate) => normalizeInput(candidate.query) === normalizedQuery,
        )
        if (!match) {
            throw new Error(
                `[fixture-bundle:${this.bundle.id}] Missing recorded query rewrite for query: ${normalizedQuery}`,
            )
        }
        return match.output
    }
}

function createFixtureOpenRouter(
    bundle: OpenRouterFixtureBundle,
): OpenRouterServiceInterface {
    return new FixtureOpenRouterService(bundle)
}

export function createTestFunctionServices(options?: {
    fixtureBundleId?: string | null
    db?: BackendDatabaseClient
}): BackendServicesModules {
    const bundle =
        options?.fixtureBundleId != null
            ? (FIXTURE_BUNDLES[options.fixtureBundleId] ?? null)
            : null
    const openRouter = bundle
        ? createFixtureOpenRouter(bundle)
        : createFallbackTestOpenRouterService()
    return createTestBackendServices({
        openRouter,
        db: options?.db,
    })
}
