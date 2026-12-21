import {
    type ContentEntity,
    type SelectorEntity,
} from './save-content-entity-shared'

export function isMediaRangeSelectorEntity(
    entity: Partial<ContentEntity> | null | undefined,
): entity is Partial<SelectorEntity> & {
    type: 'selector'
    selector_type: 'media_range'
    target_id?: string
} {
    return entity?.type === 'selector' && entity.selector_type === 'media_range'
}
