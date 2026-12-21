import { LOCAL_LANDING_DEMO_OWNER_USER_ID } from '@app/common/features/demo-mode/types'
import { localDevelopmentEnvironment } from '../../launcher/config.mjs'
import { buildCanonicalChunkSpecsForIndexing } from '../../src/features/search/indexing/shared/canonical-chunks'
import { persistSelectorChunks } from '../../src/features/search/indexing/shared/selector-chunks'
import type { FunctionHandlerDeps } from '../../src/functions/types'
import { setupDatabaseDeps } from '../../src/functions/utils/setup-deps'

async function main() {
    const env: Record<string, string> = await localDevelopmentEnvironment()
    for (const url of [
        env.MEMEX_API_URL,
        env.MEMEX_INTERNAL_REST_URL,
        env.MEMEX_INTERNAL_STORAGE_URL,
        env.QDRANT_URL,
    ]) {
        if (
            !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname)
        ) {
            throw new Error('Demo search seeding requires a local backend')
        }
    }
    Object.assign(process.env, env, {
        MEMEX_SOCIAL_PROVIDER_MODE: 'disabled',
        MEMEX_STORAGE_KEY: env.MEMEX_SERVICE_ROLE_KEY,
        MEMEX_PUBLIC_API_URL: env.MEMEX_API_URL,
        MEMEX_INTERNAL_URL: env.MEMEX_API_URL,
    })
    const userId = LOCAL_LANDING_DEMO_OWNER_USER_ID
    const deps: FunctionHandlerDeps = {
        ...setupDatabaseDeps(),
        userId,
        getApiUrl: () => env.MEMEX_API_URL,
        request: new Request(env.MEMEX_API_URL),
    }
    const { db, storage } = deps
    const { data: library, error } = await db
        .from('user_content_entities')
        .select('id, content_entities!inner(id, type, external_id, metadata)')
        .eq('user_id', userId)
        .not('content_entities.type', 'in', '(selector,chatThread)')
    if (error) throw error
    if (!library.length) return

    const qdrant = storage.searchQdrant
    if (!qdrant) throw new Error('Demo search requires local Qdrant')
    await qdrant.ensureCollection()
    let indexed = 0
    for (const { id: libraryId, content_entities: entity } of library) {
        const { id, type, external_id, metadata } = entity
        let chunks = await storage.search.getSearchChunks({
            contentEntityId: id,
        })
        if (!chunks.length) {
            const row = await storage.contentBodies.hydrateBodies(
                { id, type, ...(metadata as Record<string, unknown>) },
                { html: true, transcripts: true },
            )
            const selectorChunks = await buildCanonicalChunkSpecsForIndexing({
                deps,
                contentEntityId: id,
                contentType: type,
                externalId: external_id,
                row,
                userId,
            })
            if (!selectorChunks.length) continue
            // Preserve the seeded reader anchors and enqueue no AI jobs.
            await persistSelectorChunks({
                deps,
                userId,
                parentContentEntityId: id,
                parentLibraryId: libraryId,
                parentContentType: type,
                skipStaleCleanup: true,
                selectorChunks,
            })
            chunks = await storage.search.getSearchChunks({
                contentEntityId: id,
            })
        } else {
            // A previous run may have stopped between persistence and sync.
            const { data: queue, error: queueError } = await db
                .from('qdrant_search_sync_queue')
                .select('revision, indexed_revision')
                .eq('content_id', id)
                .single()
            if (queueError) throw queueError
            if (queue.revision === queue.indexed_revision) continue
        }
        await deps.searchWorkflow.syncSearchContentChunks({
            entityId: id,
            chunks,
        })
        indexed++
    }
    console.log(`Indexed ${indexed} local landing demo items`)
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
