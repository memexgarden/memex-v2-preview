export function remapAnnotationReferenceIds(params: {
    referenceIds: string[]
    savedReferenceIdsByClientId: Map<string, string>
}): string[] {
    return params.referenceIds.map(
        (referenceId) =>
            params.savedReferenceIdsByClientId.get(referenceId) ?? referenceId,
    )
}
