export function getHighlightRadius(): string {
    return getComputedStyle(document.documentElement)
        .getPropertyValue('--radius-sm')
        .trim()
}
