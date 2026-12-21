import type { CachedContentEntity } from '@/features/global-ui-state/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'

export function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object'
}
export function isPersistedContentEntity(
    entity: CachedContentEntity | undefined,
): entity is ContentEntity {
    if (entity == null || entity.unsaved === true) {
        return false
    }
    return entity.type !== 'annotation' || typeof entity.text === 'string'
}
