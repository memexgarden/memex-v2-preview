import {
    type ContentEntity,
    type SelectorEntity,
} from './save-content-entity-shared'

export function isGloballySharedUserSelector(
    entity: Partial<ContentEntity>,
): boolean {
    const selector = entity as Partial<SelectorEntity>
    return (
        selector.type === 'selector' &&
        (selector.selector_type === 'text_selector' ||
            selector.selector_type === 'media_range')
    )
}
