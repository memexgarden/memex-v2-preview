import type {
    AnnotationEntity,
    ContentEntity,
} from '@app/common/features/page-interactions/types'

export const isOwnAnnotation = (
    annotation: AnnotationEntity,
    currentUserId: string | undefined,
): boolean =>
    annotation.user_id == null ||
    (currentUserId != null && annotation.user_id === currentUserId)

const getEntityTimestamp = (
    entity: Pick<ContentEntity, 'created_at' | 'updated_at'>,
    field: 'created_at' | 'updated_at',
): number => {
    const value = entity[field]
    if (typeof value === 'number') {
        return value
    }
    if (typeof value === 'string') {
        return Date.parse(value) || 0
    }
    return 0
}

export const compareNewestFirst = (
    left: AnnotationEntity,
    right: AnnotationEntity,
): number =>
    getEntityTimestamp(right, 'created_at') -
        getEntityTimestamp(left, 'created_at') ||
    getEntityTimestamp(right, 'updated_at') -
        getEntityTimestamp(left, 'updated_at')
