export function isFileDrag(dataTransfer?: DataTransfer | null): boolean {
    if (!dataTransfer) {
        return false
    }
    return Array.from(dataTransfer.types).includes('Files')
}
export function getOverlayContentTitle(entity: unknown): string | undefined {
    if (!entity || typeof entity !== 'object') {
        return undefined
    }
    const maybeEntity = entity as {
        title?: unknown
        url?: unknown
        text?: unknown
    }
    for (const value of [
        maybeEntity.title,
        maybeEntity.text,
        maybeEntity.url,
    ]) {
        if (typeof value === 'string' && value.trim()) {
            return value.trim()
        }
    }
    return undefined
}

export type DashboardOverlayType = 'notes' | 'settings' | 'transcript'
export type DashboardActionMode = 'search' | 'ask'

export function getOverlayMeta(type: DashboardOverlayType): {
    title: string
    ariaLabel: string
} {
    switch (type) {
        case 'settings':
            return {
                title: 'Settings',
                ariaLabel: 'Settings',
            }
        case 'notes':
            return {
                title: 'Notes',
                ariaLabel: 'Notes',
            }
        case 'transcript':
            return {
                title: 'Transcript',
                ariaLabel: 'Transcript',
            }
    }
}
