import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'

type QdrantChunkIndexingDeps = BackendLogicProps<'searchQdrant' | 'search'>

const QDRANT_SYNC_POINTS_BATCH_SIZE = 64
const QDRANT_USER_DELETION_SYNC_CONCURRENCY = 8

type QdrantChunkInput = {
    id: string
    text: string
    chunk_type: string
}

/** Writes lexical points and payload user_ids to Qdrant before dense embeddings. */
export class QdrantChunkIndexingLogicPlugin extends Logic<
    QdrantChunkIndexingDeps,
    Record<string, never>
> {
    constructor(deps: QdrantChunkIndexingDeps) {
        super({ deps, initialState: {} })
    }

    async prepare(params: {
        entityId: string
        chunks: QdrantChunkInput[]
    }): Promise<number | null> {
        const qdrant = this.deps.storage.searchQdrant
        if (!qdrant) throw new Error('Qdrant is required for chunk indexing')
        const chunks = params.chunks.filter((chunk) => chunk.text.trim())
        if (chunks.length === 0) return null

        // Reuse the existing sync revision to fence older sync writes/cleanup
        // and populate user_ids so newly indexed points are immediately searchable.
        const [revision, userIds] = await Promise.all([
            this.deps.storage.search.getQdrantContentRevision(params.entityId),
            this.deps.storage.search.getQdrantContentUserIds(params.entityId),
        ])
        await this.syncChunkBatches({
            entityId: params.entityId,
            chunks,
            revision,
            userIds,
        })
        return revision
    }

    async syncEntity(params: {
        entityId: string
        chunks: QdrantChunkInput[]
        deleteStaleWhenEmpty?: boolean
    }): Promise<number | null> {
        const qdrant = this.deps.storage.searchQdrant
        if (!qdrant) throw new Error('Qdrant is required for chunk indexing')
        const chunks = params.chunks.filter((chunk) => chunk.text.trim())
        if (chunks.length === 0 && !params.deleteStaleWhenEmpty) {
            return null
        }

        const [revision, userIds] = await Promise.all([
            this.deps.storage.search.getQdrantContentRevision(params.entityId),
            this.deps.storage.search.getQdrantContentUserIds(params.entityId),
        ])
        if (chunks.length > 0) {
            await this.syncChunkBatches({
                entityId: params.entityId,
                chunks,
                revision,
                userIds,
            })
        }
        await qdrant.deleteContentPoints(
            params.entityId,
            chunks.map((chunk) => chunk.id),
            revision,
        )
        await this.deps.storage.search.markQdrantSearchContentIndexed({
            contentId: params.entityId,
            revision,
        })
        return revision
    }

    /**
     * Writes the content's current library users to its existing Qdrant
     * points. Library writes bump the content's sync revision, so the update
     * is fenced against older point writes the same way indexing is.
     */
    async syncSearchContentUserIds(params: {
        contentId: string
    }): Promise<void> {
        const qdrant = this.deps.storage.searchQdrant
        if (!qdrant) throw new Error('Qdrant is required for chunk indexing')
        const revision =
            await this.deps.storage.search.findQdrantContentRevision(
                params.contentId,
            )
        // No sync row means the content has never had search chunks, so it
        // has no Qdrant points to update.
        if (revision == null) return
        const userIds = await this.deps.storage.search.getQdrantContentUserIds(
            params.contentId,
        )
        await qdrant.setPayloadByContentId(
            params.contentId,
            { user_ids: userIds, revision },
            { maxRevision: revision },
        )
        await this.deps.storage.search.markQdrantSearchContentIndexed({
            contentId: params.contentId,
            revision,
        })
    }

    async deleteSearchContentPoints(params: {
        contentId: string
    }): Promise<void> {
        const qdrant = this.deps.storage.searchQdrant
        if (!qdrant) throw new Error('Qdrant is required for chunk indexing')
        const revision =
            await this.deps.storage.search.findQdrantContentRevision(
                params.contentId,
            )
        if (revision == null) return
        await qdrant.deleteContentPoints(params.contentId, [], revision)
        await this.deps.storage.search.markQdrantSearchContentIndexed({
            contentId: params.contentId,
            revision,
        })
    }

    private async syncChunkBatches(params: {
        entityId: string
        chunks: QdrantChunkInput[]
        revision: number
        userIds: string[]
    }): Promise<void> {
        const qdrant = this.deps.storage.searchQdrant
        if (!qdrant) throw new Error('Qdrant is required for chunk indexing')

        for (
            let index = 0;
            index < params.chunks.length;
            index += QDRANT_SYNC_POINTS_BATCH_SIZE
        ) {
            const batch = params.chunks.slice(
                index,
                index + QDRANT_SYNC_POINTS_BATCH_SIZE,
            )
            await qdrant.syncPoints(
                batch.map((chunk) => ({
                    id: chunk.id,
                    text: chunk.text,
                    payload: {
                        content_id: params.entityId,
                        chunk_type: chunk.chunk_type,
                        revision: params.revision,
                        user_ids: params.userIds,
                    },
                })),
            )
        }
    }

    async collectUserSearchIndexTargets(params: {
        userId: string
    }): Promise<{ ownedContentIds: string[]; libraryContentIds: string[] }> {
        const { ownedContentIds, libraryContentIds } =
            await this.deps.storage.search.listUserSearchIndexTargets(
                params.userId,
            )
        const ownedIds = new Set(ownedContentIds)
        return {
            ownedContentIds,
            libraryContentIds: libraryContentIds.filter(
                (id) => !ownedIds.has(id),
            ),
        }
    }

    async syncDeletedUserSearchIndex(params: {
        ownedContentIds: string[]
        libraryContentIds: string[]
    }): Promise<void> {
        if (!this.deps.storage.searchQdrant) return
        const tasks: Array<() => Promise<void>> = [
            ...params.ownedContentIds.map(
                (contentId) => () =>
                    this.deleteSearchContentPoints({ contentId }),
            ),
            ...params.libraryContentIds.map(
                (contentId) => () =>
                    this.syncSearchContentUserIds({ contentId }),
            ),
        ]
        if (tasks.length === 0) return

        let nextIndex = 0
        const workerCount = Math.min(
            QDRANT_USER_DELETION_SYNC_CONCURRENCY,
            tasks.length,
        )
        await Promise.all(
            Array.from({ length: workerCount }, async () => {
                while (nextIndex < tasks.length) {
                    const task = tasks[nextIndex]
                    nextIndex += 1
                    await task()
                }
            }),
        )
    }
}
