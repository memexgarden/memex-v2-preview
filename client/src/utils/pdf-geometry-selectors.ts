export function hasPdfGeometrySelector(selector: unknown): boolean {
    const position =
        selector != null &&
        typeof selector === 'object' &&
        'position' in selector
            ? selector.position
            : null
    const rawSelectors =
        position != null && typeof position === 'object'
            ? (position as { selectors?: unknown }).selectors
            : null

    return (
        Array.isArray(rawSelectors) &&
        rawSelectors.some(
            (descriptor) =>
                descriptor != null &&
                typeof descriptor === 'object' &&
                'type' in descriptor &&
                (descriptor.type === 'TextRegionSelector' ||
                    descriptor.type === 'PageShapeSelector' ||
                    descriptor.type === 'InkSelector' ||
                    descriptor.type === 'PageObjectSelector'),
        )
    )
}
