import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeCurrentPageTitle } from '@/utils/current-page-title'

function hasUsableString(value: unknown): boolean {
    return typeof value === 'string' && value.trim().length > 0
}

export function withLocalReferenceDisplayTitleFallback<T extends ContentEntity>(
    entity: T,
): T {
    if (
        entity.type !== 'twitter' ||
        (entity as ContentEntity & { unsaved?: boolean }).unsaved !== true ||
        hasUsableString((entity as { title?: unknown }).title) ||
        hasUsableString((entity as { text?: unknown }).text)
    ) {
        return entity
    }

    const localTitle =
        typeof document === 'undefined'
            ? ''
            : normalizeCurrentPageTitle(document.title)
    if (localTitle.length === 0) {
        return entity
    }

    return {
        ...entity,
        title: localTitle,
    } as T
}
