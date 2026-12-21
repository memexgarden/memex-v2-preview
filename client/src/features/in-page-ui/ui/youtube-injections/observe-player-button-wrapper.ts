export function observePlayerButtonWrapper(wrapper: HTMLElement): () => void {
    const ancestors: HTMLElement[] = []
    for (
        let element: HTMLElement | null = wrapper;
        element;
        element = element.parentElement
    ) {
        ancestors.push(element)
    }
    const update = () => {
        wrapper.style.display = wrapper.closest('.ytp-autohide')
            ? 'none'
            : 'inline-flex'
        wrapper.style.alignItems = 'center'
    }
    const observer = new MutationObserver(update)
    for (const ancestor of ancestors) {
        observer.observe(ancestor, {
            attributes: true,
            attributeFilter: ['class'],
        })
    }
    update()
    return () => observer.disconnect()
}
