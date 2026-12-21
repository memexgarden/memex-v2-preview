import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { resolveCurrentContentEntity } from '@/features/global-ui-state/ui/base-logic'

export function resolveCurrentContentEntityWithFallback(
    state:
        | {
              currentContentEntity?: unknown
              contentEntities: Record<string, ContentEntity>
          }
        | null
        | undefined,
): ContentEntity | undefined {
    if (!state) {
        return undefined
    }

    const resolved = resolveCurrentContentEntity(
        state as Parameters<typeof resolveCurrentContentEntity>[0],
    )
    if (resolved) {
        return resolved as ContentEntity
    }

    const rawCurrentContentEntity = state.currentContentEntity
    if (
        rawCurrentContentEntity != null &&
        typeof rawCurrentContentEntity === 'object' &&
        'id' in rawCurrentContentEntity &&
        typeof rawCurrentContentEntity.id === 'string'
    ) {
        const cached =
            state.contentEntities[rawCurrentContentEntity.id as string]
        if (cached) {
            return cached
        }

        if (
            'type' in rawCurrentContentEntity &&
            typeof rawCurrentContentEntity.type === 'string'
        ) {
            return rawCurrentContentEntity as ContentEntity
        }
    }

    return undefined
}
