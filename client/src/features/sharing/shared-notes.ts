export function buildSharedNotesReferenceKey(params: {
    sharedResourceId: string
    contentId: string
}): string {
    return `shared:${params.sharedResourceId}:${params.contentId}`
}
