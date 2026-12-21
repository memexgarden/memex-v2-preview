import {
    type ContentEntity,
    type SelectorEntity,
} from './save-content-entity-shared'

export function isDrawingSelectorSave(
    entity: Partial<ContentEntity>,
): entity is Partial<SelectorEntity> & { selector_type: 'drawing' } {
    return entity.type === 'selector' && entity.selector_type === 'drawing'
}
