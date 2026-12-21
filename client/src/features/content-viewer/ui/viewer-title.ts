import type { ContentEntity } from '@app/common/features/page-interactions/types'

function getDocumentTitle(
    entity: ContentEntity | null | undefined,
): string | undefined {
    if (!entity || !('title' in entity)) {
        return undefined
    }

    const title =
        typeof entity.title === 'string' ? entity.title.trim() : undefined
    return title || undefined
}

export function getFirstDocumentTitle(
    entities: Array<ContentEntity | null | undefined>,
): string | undefined {
    for (const entity of entities) {
        const title = getDocumentTitle(entity)
        if (title) {
            return title
        }
    }

    return undefined
}
