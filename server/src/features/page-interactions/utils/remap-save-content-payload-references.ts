import {
    type ContentEntity,
    type JSONContent,
    type SaveContentInputInternal,
} from './save-content-entity-shared'

import { remapAnnotationContentReferenceIds } from './remap-annotation-content-reference-ids'
import { remapAnnotationReferenceIds } from './remap-annotation-reference-ids'

export function remapSaveContentPayloadReferences(params: {
    payload: SaveContentInputInternal
    savedReferenceIdsByClientId: Map<string, string>
}): SaveContentInputInternal {
    const { payload, savedReferenceIdsByClientId } = params
    const data = payload.data as Partial<ContentEntity>
    const remappedData =
        data.type === 'selector' &&
        'target_id' in data &&
        typeof data.target_id === 'string'
            ? {
                  ...data,
                  target_id:
                      savedReferenceIdsByClientId.get(data.target_id) ??
                      data.target_id,
              }
            : data.type === 'annotation' &&
                'content' in data &&
                data.content != null &&
                savedReferenceIdsByClientId.size > 0
              ? {
                    ...data,
                    content: remapAnnotationContentReferenceIds(
                        data.content as JSONContent,
                        savedReferenceIdsByClientId,
                    ),
                }
              : data
    const remappedRelationshipReferences = (payload.unsavedReferences ?? [])
        .filter((reference) => reference.relationship_type != null)
        .map((reference) => ({
            clientReferenceId:
                savedReferenceIdsByClientId.get(reference.clientReferenceId) ??
                reference.clientReferenceId,
            relationship_type: reference.relationship_type,
        }))

    return {
        ...payload,
        data: remappedData,
        sourceContentId:
            payload.sourceContentId != null
                ? (savedReferenceIdsByClientId.get(payload.sourceContentId) ??
                  payload.sourceContentId)
                : undefined,
        relatedContentIds:
            payload.relatedContentIds != null
                ? remapAnnotationReferenceIds({
                      referenceIds: payload.relatedContentIds,
                      savedReferenceIdsByClientId,
                  })
                : undefined,
        unsavedReferences:
            remappedRelationshipReferences.length > 0
                ? remappedRelationshipReferences
                : undefined,
    }
}
