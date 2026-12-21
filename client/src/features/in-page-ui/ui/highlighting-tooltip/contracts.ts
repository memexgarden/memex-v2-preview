/**
 * Minimal cache-view contract shared by tooltip rendering and its UI Logic.
 * It intentionally does not depend on the global UI composition feature.
 */
export function resolveCurrentContentEntity<T>(state: {
    currentContentEntity?: string
    contentEntities: Record<string, T>
}): T | undefined {
    const currentContentEntityId = state.currentContentEntity
    return currentContentEntityId
        ? state.contentEntities[currentContentEntityId]
        : undefined
}
