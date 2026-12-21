type InlineStyleSnapshot = {
    value: string
    priority: string
}

export const snapshotInlineStyle = (
    element: HTMLElement,
    propertyName: string,
): InlineStyleSnapshot => ({
    value: element.style.getPropertyValue(propertyName),
    priority: element.style.getPropertyPriority(propertyName),
})

export const restoreInlineStyle = (
    element: HTMLElement,
    propertyName: string,
    snapshot: InlineStyleSnapshot,
): void => {
    if (snapshot.value) {
        element.style.setProperty(
            propertyName,
            snapshot.value,
            snapshot.priority,
        )
        return
    }

    element.style.removeProperty(propertyName)
}
