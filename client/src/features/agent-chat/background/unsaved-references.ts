import type { SaveContentUnsavedReference } from '@app/common/features/page-interactions/cloud-functions/types'

export function getSelectedUnsavedReferences(params: {
    references: SaveContentUnsavedReference[]
    selectedClientReferenceIds: string[]
}): SaveContentUnsavedReference[] {
    const referencesByClientId = new Map(
        params.references.map((reference) => [
            reference.clientReferenceId,
            reference,
        ]),
    )
    const selectedReferences: SaveContentUnsavedReference[] = []
    const visitedClientIds = new Set<string>()
    const resolvingClientIds = new Set<string>()

    const visit = (clientReferenceId: string): void => {
        if (visitedClientIds.has(clientReferenceId)) return
        if (resolvingClientIds.has(clientReferenceId)) {
            throw new Error(
                'Unsaved reference selector dependencies contain a cycle',
            )
        }

        const reference = referencesByClientId.get(clientReferenceId)
        if (!reference) return

        resolvingClientIds.add(clientReferenceId)
        const targetId = (
            reference.entity as { target_id?: unknown } | undefined
        )?.target_id
        if (
            reference.entity?.type === 'selector' &&
            typeof targetId === 'string'
        ) {
            visit(targetId)
        }
        resolvingClientIds.delete(clientReferenceId)
        visitedClientIds.add(clientReferenceId)
        selectedReferences.push(reference)
    }

    for (const clientReferenceId of params.selectedClientReferenceIds) {
        visit(clientReferenceId)
    }
    return selectedReferences
}
