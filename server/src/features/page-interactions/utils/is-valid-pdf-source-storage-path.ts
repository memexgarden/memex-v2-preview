export function isValidPdfSourceStoragePath(params: {
    contentEntityId: string
    storagePath: string
}): boolean {
    const storagePath = params.storagePath.trim()
    const contentScopedPrefix = `${params.contentEntityId}/`
    const provisionalPrefix = `pending/${params.contentEntityId}/`
    const matchesContentScoped = storagePath.startsWith(contentScopedPrefix)
    const matchesProvisional = storagePath.startsWith(provisionalPrefix)
    if (!matchesContentScoped && !matchesProvisional) {
        return false
    }
    if (storagePath.includes('..') || storagePath.includes('\\')) {
        return false
    }
    return matchesContentScoped
        ? storagePath.length > contentScopedPrefix.length
        : storagePath.length > provisionalPrefix.length
}
