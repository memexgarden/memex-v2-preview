import type {
  AnnotationEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import {
  filterContentEntityReferences,
  getContentEntityReferenceIds,
} from "@app/common/features/page-interactions/types";
import {
  extractMemexReferenceIdsFromJSONContent,
  getAnnotationReferenceContentIds,
} from "@app/common/features/core/utils/content/reference-content-ids";
import type { ExtGlobalUIState } from "@/features/global-ui-state/types";

type EntityState = Pick<
  ExtGlobalUIState,
  "contentEntities" | "referencesByContentEntityId"
>;

/** The selector of the clicked highlight, or null when it is not a selector. */
export function getClickedSelector(params: {
  clickedSelectorId: string | null;
  contentEntities: ExtGlobalUIState["contentEntities"];
}): SelectorEntity | null {
  const selectorId = params.clickedSelectorId;
  if (!selectorId) {
    return null;
  }
  const entity = params.contentEntities[selectorId];

  return entity?.type === "selector" ? (entity as SelectorEntity) : null;
}

function getAnnotationReferenceIds(
  state: Pick<ExtGlobalUIState, "referencesByContentEntityId">,
  annotation: AnnotationEntity,
): string[] {
  const referenceEntry = state.referencesByContentEntityId[annotation.id];
  const directReferenceIds = getContentEntityReferenceIds(
    referenceEntry?.contentEntityIds,
  );

  return getAnnotationReferenceContentIds({
    annotationContent: annotation.content,
    relatedContentIds:
      directReferenceIds.length > 0
        ? directReferenceIds
        : annotation.reference_content_ids,
  });
}

/** The annotations that reference the selector. */
export function findAnnotationsForSelector(
  state: EntityState,
  selectorId: string,
): AnnotationEntity[] {
  const contentEntities = state.contentEntities ?? {};

  return Object.values(contentEntities).filter(
    (entity): entity is AnnotationEntity =>
      entity?.type === "annotation" &&
      getAnnotationReferenceIds(state, entity).includes(selectorId),
  );
}

/** Whether the current user made the selector or one of its annotations. */
export function isSelectorOwnedByCurrentUser(
  state: EntityState & Pick<ExtGlobalUIState, "user">,
  selectorId: string,
): boolean {
  const currentUserId = state.user?.id?.trim();
  if (!currentUserId) {
    return false;
  }

  const selector = state.contentEntities?.[selectorId];
  if (!selector || selector.type !== "selector") {
    return false;
  }

  if (selector.user_id?.trim() === currentUserId) {
    return true;
  }

  return findAnnotationsForSelector(state, selectorId).some(
    (annotation) => annotation.user_id?.trim() === currentUserId,
  );
}

/** Whether the selector is the only reference of the annotation. */
export function annotationOnlyReferencesSelector(params: {
  state: Pick<ExtGlobalUIState, "referencesByContentEntityId">;
  annotation: AnnotationEntity;
  selector: SelectorEntity;
}): boolean {
  const contentReferenceIds = extractMemexReferenceIdsFromJSONContent(
    params.annotation.content,
  );
  const referenceIds =
    contentReferenceIds.length > 0
      ? contentReferenceIds
      : getAnnotationReferenceIds(params.state, params.annotation).filter(
          (referenceId) => referenceId !== params.selector.target_id,
        );

  return referenceIds.length === 1 && referenceIds[0] === params.selector.id;
}

/** The entity cache without the deleted entities and the references to them. */
export function getCacheWithoutEntities(params: {
  state: EntityState;
  deletedIds: ReadonlySet<string>;
}): EntityState {
  const { state, deletedIds } = params;
  const contentEntities = {
    ...(state.contentEntities ?? {}),
  };
  for (const deletedId of deletedIds) {
    delete contentEntities[deletedId];
  }

  const referencesByContentEntityId = {
    ...state.referencesByContentEntityId,
  };
  for (const deletedId of deletedIds) {
    delete referencesByContentEntityId[deletedId];
  }
  for (const [contentId, references] of Object.entries(
    referencesByContentEntityId,
  )) {
    referencesByContentEntityId[contentId] = {
      contentEntityIds: filterContentEntityReferences(
        references.contentEntityIds,
        (reference) => !deletedIds.has(reference.id),
      ),
      tagIds: references.tagIds,
    };
  }

  return { contentEntities, referencesByContentEntityId };
}
