import type { ContentEntity } from '../types'

export function getContentEntityCreatedAt(
    data: Pick<Partial<ContentEntity>, 'created_at'>,
): number | undefined {
    return typeof data.created_at === 'number' &&
        Number.isFinite(data.created_at)
        ? data.created_at
        : undefined
}
