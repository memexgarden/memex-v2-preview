const PUBLIC_SHARED_ACCESS_MODES = new Set([
    'public_link',
    'public_link_contribute',
])

export function filterAuthorizedChatRootIds(params: {
    userId: string
    threadId: string
    candidateRootIds: string[]
    existingRootIds: string[]
    ownedRootIds: string[]
    sharedResources: Array<{
        id: string
        resourceId: string
        ownerUserId: string
        accessMode: string
    }>
    activeGrantedSharedResourceIds: string[]
}): string[] {
    const existing = new Set(params.existingRootIds)
    const owned = new Set(params.ownedRootIds)
    const activeGrants = new Set(params.activeGrantedSharedResourceIds)
    const sharedByRoot = new Map<
        string,
        (typeof params.sharedResources)[number][]
    >()
    for (const resource of params.sharedResources) {
        const resources = sharedByRoot.get(resource.resourceId) ?? []
        resources.push(resource)
        sharedByRoot.set(resource.resourceId, resources)
    }

    return [
        ...new Set(
            params.candidateRootIds
                .map((id) => id.trim())
                .filter((id) => id && id !== params.threadId),
        ),
    ].filter((rootId) => {
        if (!existing.has(rootId)) return false
        if (owned.has(rootId)) return true
        return Boolean(
            sharedByRoot
                .get(rootId)
                ?.some(
                    (share) =>
                        share.ownerUserId === params.userId ||
                        PUBLIC_SHARED_ACCESS_MODES.has(share.accessMode) ||
                        activeGrants.has(share.id),
                ),
        )
    })
}
