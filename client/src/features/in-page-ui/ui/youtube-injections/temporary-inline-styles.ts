export function applyTemporaryInlineStyles(
    element: HTMLElement,
    declarations: ReadonlyArray<
        readonly [property: string, value: string, priority?: string]
    >,
) {
    const { style } = element
    const snapshots = declarations.map(([property, value, priority]) => {
        const previousValue = style.getPropertyValue(property)
        const previousPriority = style.getPropertyPriority(property)
        style.setProperty(property, value, priority)
        return {
            property,
            previousValue,
            previousPriority,
            appliedValue: style.getPropertyValue(property),
            appliedPriority: style.getPropertyPriority(property),
        }
    })
    return {
        element,
        restore: () => {
            for (const snapshot of snapshots) {
                const { property, previousValue, previousPriority } = snapshot
                if (
                    style.getPropertyValue(property) ===
                        snapshot.appliedValue &&
                    style.getPropertyPriority(property) ===
                        snapshot.appliedPriority
                ) {
                    style.setProperty(property, previousValue, previousPriority)
                }
            }
        },
    }
}
