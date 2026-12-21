import { extractTextFromTiptapJSON } from '@app/common/features/annotations'
import type { JSONContent } from '@app/common/types/tiptap-json-content'
import {
    buildEmbeddingGenerationIssue,
    insertPendingEmbeddings,
} from '../shared/embeddings'
import { buildCanonicalChunkSpecsForIndexing } from '../shared/canonical-chunks'
import { syncAndEmbedContentEntity } from '../../logic/content-entity-embedding-logic'
import { splitAnnotationSections } from '../../extractors/shared/annotation'
import { persistSelectorChunks } from '../shared/selector-chunks'
import type { IndexingContext, IndexingHandler } from '../shared/types'

function buildAnnotationChunkRow(
    contentRow: Record<string, unknown>,
): Record<string, unknown> {
    if (!contentRow.content || typeof contentRow.content !== 'object') {
        return contentRow
    }

    const contentText = extractTextFromTiptapJSON({
        content: contentRow.content as JSONContent,
    }).trim()
    if (contentText.length === 0) {
        return contentRow
    }

    if (typeof contentRow.text !== 'string') {
        return {
            ...contentRow,
            text: contentText,
        }
    }

    const sections = splitAnnotationSections(contentRow.text)
    return {
        ...contentRow,
        text: [
            contentText,
            ...sections.referenceTexts.map((referenceText) =>
                referenceText.replace(/\n?=+$/u, '').trim(),
            ),
        ]
            .filter((section) => section.trim().length > 0)
            .join('\n====\n'),
    }
}

export const indexAnnotationContent: IndexingHandler = async (
    context: IndexingContext,
) => {
    let embeddingUpdated = false
    const canonicalChunks = await buildCanonicalChunkSpecsForIndexing({
        deps: context.deps,
        contentEntityId: context.row.id,
        contentType: context.effectiveType,
        externalId: context.row.external_id,
        row: buildAnnotationChunkRow(context.contentRow),
        userId: context.effectiveUserId,
    })
    const persistedChunks = await persistSelectorChunks({
        deps: context.deps,
        parentContentEntityId: context.row.id,
        parentContentType: context.effectiveType,
        preserveStaleSelectorRows: context.preserveStaleSelectorRowsRequested,
        selectorChunks: canonicalChunks,
    })
    const canonicalChunkEmbeddings = persistedChunks.chunks
    // Write the annotation's Qdrant points and drop points of removed chunks
    // in this call; embeddings below only add the dense vectors.
    await syncAndEmbedContentEntity({
        deps: context.deps,
        entityId: context.row.id,
        embedPendingChunks: false,
        deleteStaleWhenEmpty: persistedChunks.hadPriorIndexRows,
        errorLabel: 'Annotation embedding error:',
    })
    const embeddingErrors: unknown[] = []
    if (!context.skipEmbeddingsRequested && context.supportsEmbeddings) {
        embeddingUpdated =
            !context.skipEmbedding && canonicalChunkEmbeddings.length > 0
                ? await insertPendingEmbeddings({
                      deps: context.deps,
                      userId:
                          context.processingUserId ??
                          context.deps.userId ??
                          context.effectiveUserId,
                      entityId: context.row.id,
                      items: canonicalChunkEmbeddings,
                      errorLabel: 'Annotation embedding error:',
                      skipPrepare: true,
                      onEmbeddingError: (error) => embeddingErrors.push(error),
                  })
                : false
    } else if (
        !context.skipEmbeddingsRequested &&
        !context.supportsEmbeddings
    ) {
        context.deps.services.logger.warn(
            'Skipping embeddings because OpenRouter embeddings are unavailable',
            { entityId: context.row.id },
        )
    }

    return {
        ftsUpdated: false,
        embeddingUpdated,
        embeddingIssue: buildEmbeddingGenerationIssue({
            errors: embeddingErrors,
            itemCount: canonicalChunkEmbeddings.length,
            embeddingUpdated,
        }),
    }
}
