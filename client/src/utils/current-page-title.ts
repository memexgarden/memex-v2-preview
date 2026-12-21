export function normalizeCurrentPageTitle(
    title: string | null | undefined,
): string {
    if (typeof title !== 'string') {
        return ''
    }

    return title.trim().replace(/^(?:\(\d+\)\s*)+/, '')
}
