/// <reference lib="deno.ns" />
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import type { Database as EdgeDatabase } from '../vendored/common/storage/database.types.ts'
import { EMBED_MODEL } from '../vendored/server-src/features/search/constants.ts'
import {
    loadFixtureBundle,
    type OpenRouterFixtureBundle,
} from './fixture-bundles.ts'

type IndexedWebPageFixture = {
    title: string
    ftsText: string
    embeddingInputs: string[]
}

const INDEXED_WEB_PAGE_FIXTURES: Record<string, IndexedWebPageFixture[]> = {
    'ai-chat-everything-memex-iran-vs-biotech': [
        {
            title: 'Iran conflict briefing and sanctions pressure',
            ftsText: [
                'Iran conflict briefing and sanctions pressure',
                'Iran conflict briefing',
                'Iran conflict notes covering missile exchanges, sanctions pressure, and diplomacy signals.',
                'Regional escalation watchpoints matter for a tweet draft.',
            ].join('\n'),
            embeddingInputs: [
                'Iran conflict briefing',
                'Iran conflict notes covering missile exchanges, sanctions pressure, and diplomacy signals.',
                'Regional escalation watchpoints matter for a tweet draft.',
            ],
        },
        {
            title: 'Iran diplomacy and regional escalation',
            ftsText: [
                'Iran diplomacy and regional escalation',
                'Iran diplomacy and regional escalation',
                'Iran analysis on oil risk, regional escalation, and diplomatic fallout for a tweet thread.',
                'Sanctions and missile exchanges remain central.',
            ].join('\n'),
            embeddingInputs: [
                'Iran diplomacy and regional escalation',
                'Iran analysis on oil risk, regional escalation, and diplomatic fallout for a tweet thread.',
                'Sanctions and missile exchanges remain central.',
            ],
        },
        {
            title: 'Biotech CRISPR funding watch',
            ftsText: [
                'Biotech CRISPR funding watch',
                'Biotech CRISPR funding watch',
                'Biotech founders discuss CRISPR funding, platform risk, and tweet-length summaries for investors.',
                'Drug discovery execution remains the focus.',
            ].join('\n'),
            embeddingInputs: [
                'Biotech CRISPR funding watch',
                'Biotech founders discuss CRISPR funding, platform risk, and tweet-length summaries for investors.',
                'Drug discovery execution remains the focus.',
            ],
        },
        {
            title: 'Biotech platform diligence and venture funding',
            ftsText: [
                'Biotech platform diligence and venture funding',
                'Biotech platform diligence',
                'Biotech investors discuss venture funding, platform diligence, and tweet drafts for startup updates.',
                'CRISPR tooling and drug discovery dominate the notes.',
            ].join('\n'),
            embeddingInputs: [
                'Biotech platform diligence',
                'Biotech investors discuss venture funding, platform diligence, and tweet drafts for startup updates.',
                'CRISPR tooling and drug discovery dominate the notes.',
            ],
        },
    ],
}

function normalizeInput(value: string): string {
    return value.replace(/\r\n?/g, '\n').trim()
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitForContentEntityVisibility(params: {
    bundleId: string
    entityId: string
    db: SupabaseClient<EdgeDatabase>
    maxAttempts?: number
}): Promise<void> {
    const maxAttempts = params.maxAttempts ?? 5

    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const { data, error } = await params.db
            .from('content_entities')
            .select('id')
            .eq('id', params.entityId)
            .maybeSingle()

        if (error) {
            throw error
        }
        if (data?.id === params.entityId) {
            return
        }
        if (attempt < maxAttempts - 1) {
            await sleep(50 * (attempt + 1))
        }
    }

    throw new Error(
        `[fixture-bundle:${params.bundleId}] Timed out waiting for content entity visibility: ${params.entityId}`,
    )
}

function resolveIndexedWebPageFixture(params: {
    bundleId: string
    title: string
}): IndexedWebPageFixture | null {
    const bundleFixtures = INDEXED_WEB_PAGE_FIXTURES[params.bundleId] ?? []
    const normalizedTitle = normalizeInput(params.title)

    return (
        bundleFixtures.find(
            (fixture) => normalizeInput(fixture.title) === normalizedTitle,
        ) ?? null
    )
}

function buildEmbeddingLookup(
    bundle: OpenRouterFixtureBundle,
): Map<string, number[]> {
    return new Map(
        bundle.embeddings.map((embedding) => [
            normalizeInput(embedding.input),
            embedding.vector,
        ]),
    )
}

function toPgVector(values: number[]): string {
    return `[${values.join(',')}]`
}

export async function applyFixtureIndexContentIfAvailable(params: {
    bundleId?: string | null
    entityId: string
    contentType: string
    contentRow: Record<string, unknown>
    db: SupabaseClient<EdgeDatabase>
    skipEmbedding: boolean
    skipEmbeddingsRequested: boolean
}): Promise<{
    success: boolean
    ftsUpdated: boolean
    embeddingUpdated: boolean
    message?: string
} | null> {
    if (!params.bundleId || params.contentType !== 'web') {
        return null
    }

    const title =
        typeof params.contentRow.title === 'string'
            ? params.contentRow.title
            : ''
    if (title.length === 0) {
        return null
    }

    const pageFixture = resolveIndexedWebPageFixture({
        bundleId: params.bundleId,
        title,
    })
    if (!pageFixture) {
        return null
    }

    const bundle = await loadFixtureBundle(params.bundleId)
    const embeddingLookup = buildEmbeddingLookup(bundle)
    await waitForContentEntityVisibility({
        bundleId: params.bundleId,
        entityId: params.entityId,
        db: params.db,
    })
    const { error: ftsError } = await params.db.rpc('update_search_vector', {
        p_entity_id: params.entityId,
        p_text: pageFixture.ftsText,
    })

    if (ftsError) {
        throw ftsError
    }

    if (params.skipEmbedding || params.skipEmbeddingsRequested) {
        return {
            success: true,
            ftsUpdated: true,
            embeddingUpdated: false,
            message: params.skipEmbeddingsRequested
                ? 'Fixture embedding skipped by request'
                : 'Fixture embedding skipped due to debouncing',
        }
    }

    const now = new Date().toISOString()
    const indexedChunkRows = pageFixture.embeddingInputs.map((input, index) => {
        const vector = embeddingLookup.get(normalizeInput(input))
        if (!vector) {
            throw new Error(
                `[fixture-bundle:${params.bundleId}] Missing indexed embedding for: ${input}`,
            )
        }

        const searchChunkId = crypto.randomUUID()
        const selectorId = crypto.randomUUID()

        return {
            selectorRow: {
                id: selectorId,
                type: 'selector',
                metadata: {
                    selector_type: index === 0 ? 'title' : 'text_chunk',
                    quote: input,
                },
                created_at: now,
                updated_at: now,
            },
            chunkRow: {
                id: searchChunkId,
                content_entity_id: params.entityId,
                strategy_key: 'canonical-chunks',
                strategy_version: 1,
                chunk_type: index === 0 ? 'title' : 'chunk',
                ordinal: index,
                text: input,
                metadata: {
                    chunk_role: index === 0 ? 'title' : 'chunk',
                    selector_type: index === 0 ? 'title' : 'text_chunk',
                },
                embedding: toPgVector(vector),
                model_version: EMBED_MODEL,
                embedding_updated_at: now,
                created_at: now,
                updated_at: now,
            },
            anchorRow: {
                search_chunk_id: searchChunkId,
                selector_content_entity_id: selectorId,
                role: 'primary',
                ordinal: 0,
            },
        }
    })

    const { error: deleteChunksError } = await params.db
        .from('content_search_chunks')
        .delete()
        .eq('content_entity_id', params.entityId)
        .eq('strategy_key', 'canonical-chunks')
        .eq('strategy_version', 1)
    if (deleteChunksError) {
        throw deleteChunksError
    }

    const { error: selectorInsertError } = await params.db
        .from('content_entities')
        .insert(indexedChunkRows.map((row) => row.selectorRow))
    if (selectorInsertError) {
        throw selectorInsertError
    }

    const { error: chunkInsertError } = await params.db
        .from('content_search_chunks')
        .insert(indexedChunkRows.map((row) => row.chunkRow))
    if (chunkInsertError) {
        throw chunkInsertError
    }

    const { error: anchorInsertError } = await params.db
        .from('content_search_chunk_anchors')
        .insert(indexedChunkRows.map((row) => row.anchorRow))
    if (anchorInsertError) {
        throw anchorInsertError
    }

    return {
        success: true,
        ftsUpdated: true,
        embeddingUpdated: indexedChunkRows.length > 0,
        message: 'Fixture-backed index applied',
    }
}
