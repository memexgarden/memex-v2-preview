import type {
    DrawingSelectorEntity,
    ImageSelectorEntity,
} from '@app/common/features/page-interactions/types'
import type {
    PageSelector,
    Selector,
    ShapeSelector,
} from '@/features/annotations/types/api'

export function getImageSelectorDescriptors(
    selector: ImageSelectorEntity,
): Selector[] | null {
    const rawSelectors = selector.position?.['selectors']
    if (!Array.isArray(rawSelectors)) {
        return null
    }

    const descriptors = rawSelectors.filter(
        (descriptor): descriptor is Selector =>
            descriptor != null &&
            typeof descriptor === 'object' &&
            'type' in descriptor &&
            typeof descriptor.type === 'string',
    )
    const pageSelector = descriptors.find(
        (descriptor): descriptor is PageSelector =>
            descriptor.type === 'PageSelector',
    )
    const shapeSelector = descriptors.find(
        (descriptor): descriptor is ShapeSelector =>
            descriptor.type === 'ShapeSelector',
    )

    return pageSelector && shapeSelector ? descriptors : null
}

export function getDrawingSelectorDescriptors(
    selector: DrawingSelectorEntity,
): Selector[] | null {
    const rawSelectors = selector.position?.['selectors']
    if (!Array.isArray(rawSelectors)) {
        return null
    }

    const descriptors = rawSelectors.filter(
        (descriptor): descriptor is Selector =>
            descriptor != null &&
            typeof descriptor === 'object' &&
            'type' in descriptor &&
            typeof descriptor.type === 'string',
    )
    const pageSelector = descriptors.find(
        (descriptor): descriptor is PageSelector =>
            descriptor.type === 'PageSelector',
    )
    const shapeSelector = descriptors.find(
        (descriptor): descriptor is ShapeSelector =>
            descriptor.type === 'ShapeSelector',
    )

    return pageSelector && shapeSelector ? descriptors : null
}
