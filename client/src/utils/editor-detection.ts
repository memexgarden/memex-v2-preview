export function isFormElement(element: HTMLElement): boolean {
    const tagName = element.tagName.toLowerCase()

    if (tagName === 'textarea' || tagName === 'select') {
        return true
    }

    if (tagName === 'input') {
        const inputType = (element as HTMLInputElement).type?.toLowerCase()
        return [
            'text',
            'search',
            'email',
            'password',
            'url',
            'tel',
            'number',
            'date',
            'datetime-local',
            'month',
            'time',
            'week',
            'color',
        ].includes(inputType)
    }

    return false
}

export function isInsideEditor(
    event: UIEvent | Event | null | undefined,
    document: Document,
): boolean {
    const activeElement = document.activeElement
    if (
        activeElement instanceof HTMLElement &&
        (activeElement.closest('.memex-editor-wrapper') ||
            activeElement.isContentEditable ||
            isFormElement(activeElement))
    ) {
        return true
    }

    if (!event) return false

    for (const node of event.composedPath()) {
        if (!(node instanceof HTMLElement)) continue
        if (
            node.closest('.memex-editor-wrapper') ||
            node.isContentEditable ||
            isFormElement(node) ||
            node.closest('[contenteditable="true"]') ||
            node.closest('[contenteditable=""]')
        ) {
            return true
        }
    }

    const target = event.target
    return (
        target instanceof HTMLElement &&
        (target.closest('.memex-editor-wrapper') !== null ||
            target.isContentEditable ||
            isFormElement(target))
    )
}
