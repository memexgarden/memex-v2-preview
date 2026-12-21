/// <reference lib="deno.ns" />
import aiChatAutoSearchSteveJobsBundle from './bundles/ai-chat-auto-search-steve-jobs.ts'

export type FixtureEmbeddingRecord = {
    input: string
    vector: number[]
}

export type FixtureQueryRewriteRecord = {
    query: string
    output: string
}

export type FixtureRerankConfig = {
    originalQuery: string
    rankedMatchOrder: string[]
}

export type FixtureThreadTitleRecord = {
    promptPrefix: string
    output: string
}

export type FixtureAssistantConfig = {
    baseResponse: string
    iranKeywords: string[]
    biotechKeywords: string[]
    streamChunks?: string[]
    failurePromptMarker?: string
    failureChunks?: string[]
    searchDecision?: 'reuse-existing' | 'search'
}

export type OpenRouterFixtureBundle = {
    id: string
    embeddings: FixtureEmbeddingRecord[]
    deterministicEmbeddingInputs?: string[]
    queryRewrites: FixtureQueryRewriteRecord[]
    rerank: FixtureRerankConfig
    threadTitles: FixtureThreadTitleRecord[]
    assistant: FixtureAssistantConfig
}

const bundleFiles: Record<string, string> = {
    'ai-chat-everything-memex-iran-vs-biotech':
        'ai-chat-everything-memex-iran-vs-biotech.json',
    'ai-chat-send-message-indexing': 'ai-chat-send-message-indexing.json',
    'ui-e2e-ask-ai': 'ui-e2e-ask-ai.json',
}

const bundleCache = new Map<string, Promise<OpenRouterFixtureBundle>>()

export async function loadFixtureBundle(
    bundleId: string,
): Promise<OpenRouterFixtureBundle> {
    if (bundleId === aiChatAutoSearchSteveJobsBundle.id) {
        return aiChatAutoSearchSteveJobsBundle
    }

    const cached = bundleCache.get(bundleId)
    if (cached) {
        return cached
    }

    const bundleFile = bundleFiles[bundleId]
    if (!bundleFile) {
        throw new Error(
            `[fixture-bundle:${bundleId}] Unknown fixture bundle identifier`,
        )
    }

    const nextPromise = Deno.readTextFile(
        new URL(`./bundles/${bundleFile}`, import.meta.url),
    ).then((source) => JSON.parse(source) as OpenRouterFixtureBundle)
    bundleCache.set(bundleId, nextPromise)
    return nextPromise
}
