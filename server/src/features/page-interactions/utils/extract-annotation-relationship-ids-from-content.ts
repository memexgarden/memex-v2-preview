import { extractMemexReferenceIdsFromJSONContent } from './save-content-entity-shared'

export function extractAnnotationRelationshipIdsFromContent(
    content: unknown,
): string[] {
    return [
        ...new Set(
            extractMemexReferenceIdsFromJSONContent(content).filter(
                (referenceId) =>
                    typeof referenceId === 'string' &&
                    referenceId.trim().length > 0,
            ),
        ),
    ]
}
