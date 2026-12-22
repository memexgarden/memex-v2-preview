import type {
  ReferencedAnnotationSelector,
  SelectorWithRuntimeTarget,
} from "./annotation-save-types";
import type { ExtGlobalUIState } from "../types";
import type {
  SaveContentOutput,
  SaveContentReceiptOutput,
  SaveContentUnsavedReference,
} from "@app/common/features/page-interactions/handlers/types";
import type {
  ContentEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { resolveCachedContentEntityByAnyId } from "../utils/content-reference-cache";
import type { CachedContentEntity } from "@/features/core/utils/content-entity-cache";
import type { GlobalUIPartDeps } from "./global-ui-host";

type GlobalUINoteReferencesControllerDeps = Pick<
  GlobalUIPartDeps,
  "addContentEntitiesToCache" | "getState" | "setSharedState"
>;

/**
 * Builds the unsaved references that a note save sends for content and
 * selectors that are not saved yet, and applies the saved entities that come
 * back.
 */
export class GlobalUINoteReferencesController {
  constructor(private readonly deps: GlobalUINoteReferencesControllerDeps) {}

  private get state() {
    return this.deps.getState();
  }

  private inFlightSourceContentSaveCount = new Map<string, number>();

  buildCachedContentUnsavedReference(params: {
    referenceId: ContentEntity["id"];
    entity: CachedContentEntity;
  }): SaveContentUnsavedReference | undefined {
    if (params.entity.unsaved !== true || params.entity.type === "selector") {
      return undefined;
    }

    const { unsaved: _unsaved, ...entity } = params.entity;
    return {
      clientReferenceId: params.referenceId,
      entity: entity as SaveContentUnsavedReference["entity"],
    };
  }

  hasInFlightSourceContentSave = (
    targetContentId: ContentEntity["id"],
  ): boolean => {
    return (
      (this.inFlightSourceContentSaveCount.get(targetContentId) ?? 0) > 0 ||
      this.state.pendingSearchEntries[targetContentId]?.loadState === "running"
    );
  };

  incrementInFlightSourceContentSave(
    targetContentId: ContentEntity["id"],
  ): void {
    this.inFlightSourceContentSaveCount.set(
      targetContentId,
      (this.inFlightSourceContentSaveCount.get(targetContentId) ?? 0) + 1,
    );
  }

  decrementInFlightSourceContentSave(
    targetContentId: ContentEntity["id"],
  ): void {
    const remaining =
      (this.inFlightSourceContentSaveCount.get(targetContentId) ?? 0) - 1;
    if (remaining <= 0) {
      this.inFlightSourceContentSaveCount.delete(targetContentId);
    } else {
      this.inFlightSourceContentSaveCount.set(targetContentId, remaining);
    }
  }

  buildReferencedContentUnsavedReferences(params: {
    referenceIds: ContentEntity["id"][];
    existingReferences: SaveContentUnsavedReference[];
  }): SaveContentUnsavedReference[] {
    const existingClientIds = new Set(
      params.existingReferences.map((reference) => reference.clientReferenceId),
    );
    const references: SaveContentUnsavedReference[] = [];

    for (const referenceId of params.referenceIds) {
      if (existingClientIds.has(referenceId)) {
        continue;
      }

      const entity = resolveCachedContentEntityByAnyId(this.state, referenceId);
      if (!entity) {
        continue;
      }

      const reference = this.buildCachedContentUnsavedReference({
        referenceId,
        entity,
      });
      if (!reference) {
        continue;
      }

      existingClientIds.add(reference.clientReferenceId);
      references.push(reference);
    }

    return references;
  }

  getSavedEntityForUnsavedReference(params: {
    reference: SaveContentUnsavedReference;
    savedEntities: ContentEntity[];
  }): ContentEntity | undefined {
    const referenceEntity = params.reference.entity;
    if (!referenceEntity) {
      return undefined;
    }
    return params.savedEntities.find((entity) => {
      if (entity.id === params.reference.clientReferenceId) {
        return true;
      }
      if (
        typeof referenceEntity.id === "string" &&
        entity.id === referenceEntity.id
      ) {
        return true;
      }
      if (entity.type !== referenceEntity.type) {
        return false;
      }

      const referenceExternalId = (referenceEntity as { external_id?: unknown })
        .external_id;
      const savedExternalId = (entity as { external_id?: unknown }).external_id;
      if (
        typeof referenceExternalId === "string" &&
        referenceExternalId.length > 0 &&
        referenceExternalId === savedExternalId
      ) {
        return true;
      }

      const referenceUrl = (referenceEntity as { url?: unknown }).url;
      const savedUrl = (entity as { url?: unknown }).url;
      return (
        typeof referenceUrl === "string" &&
        referenceUrl.length > 0 &&
        referenceUrl === savedUrl
      );
    });
  }

  applySavedUnsavedReferenceEntities(params: {
    saveResult?: SaveContentOutput | SaveContentReceiptOutput | void;
    unsavedReferences: SaveContentUnsavedReference[];
  }): void {
    const savedEntities =
      params.saveResult && "entities" in params.saveResult
        ? params.saveResult.entities
        : [];
    if (savedEntities.length > 0) {
      this.deps.addContentEntitiesToCache(savedEntities);
    }

    const nonSelectorReferences = params.unsavedReferences.filter(
      (reference) =>
        reference.entity != null && reference.entity.type !== "selector",
    );
    if (nonSelectorReferences.length === 0) {
      return;
    }

    let didUpdateState = false;
    let nextCurrentContentEntity = this.state.currentContentEntity;
    const nextContentEntities: ExtGlobalUIState["contentEntities"] = {
      ...this.state.contentEntities,
    };

    for (const reference of nonSelectorReferences) {
      const cachedEntity = resolveCachedContentEntityByAnyId(
        this.state,
        reference.clientReferenceId,
      );
      if (cachedEntity?.unsaved !== true) {
        continue;
      }

      const savedEntity = this.getSavedEntityForUnsavedReference({
        reference,
        savedEntities,
      });
      const nextEntity = savedEntity ?? cachedEntity;

      if (cachedEntity.id !== nextEntity.id) {
        delete nextContentEntities[cachedEntity.id];
      }
      nextContentEntities[nextEntity.id] = {
        ...nextEntity,
        unsaved: false,
      } as CachedContentEntity;

      if (
        nextCurrentContentEntity === reference.clientReferenceId ||
        nextCurrentContentEntity === cachedEntity.id
      ) {
        nextCurrentContentEntity = nextEntity.id;
      }
      didUpdateState = true;
    }

    if (!didUpdateState) {
      return;
    }

    this.deps.setSharedState({
      contentEntities: nextContentEntities,
      currentContentEntity: nextCurrentContentEntity,
    });
  }

  collectReferencedSelectorsFromReferenceIds(params: {
    referenceIds: ContentEntity["id"][];
    targetContentId: ContentEntity["id"];
  }): ReferencedAnnotationSelector[] {
    const referencedSelectors: ReferencedAnnotationSelector[] = [];

    for (const refId of params.referenceIds) {
      const entity = resolveCachedContentEntityByAnyId(this.state, refId) as
        ContentEntity | undefined;
      if (entity?.type !== "selector") {
        continue;
      }

      const selector = entity as SelectorWithRuntimeTarget;
      const {
        id: _id,
        type: _type,
        target_id,
        target_entity: _targetEntity,
        targetEntity: _targetEntityCamelCase,
        target_content: _targetContent,
        targetContent: _targetContentCamelCase,
        user_id,
        created_at,
        updated_at,
        external_id,
        tag_ids: _tag_ids,
        reference_content_ids,
        unsaved,
        ...metadata
      } = selector as SelectorEntity & {
        target_id: string;
        user_id?: string;
        created_at?: number;
        updated_at?: number;
        external_id?: string;
        tag_ids?: string[];
        reference_content_ids?: string[];
        unsaved?: boolean;
        target_entity?: ContentEntity;
        targetEntity?: ContentEntity;
        target_content?: ContentEntity;
        targetContent?: ContentEntity;
      };

      if (!target_id) {
        continue;
      }

      const targetEntity =
        selector.target_entity ??
        selector.targetEntity ??
        selector.target_content ??
        selector.targetContent ??
        resolveCachedContentEntityByAnyId(this.state, target_id);
      const resolvedTargetContentId = targetEntity?.id ?? target_id;

      referencedSelectors.push({
        id: selector.id,
        metadata: metadata as Record<string, unknown>,
        targetContentId: resolvedTargetContentId,
        unsaved: unsaved === true,
      });
    }

    return referencedSelectors;
  }

  buildSelectorUnsavedReferences(
    referencedSelectors: ReferencedAnnotationSelector[],
  ): SaveContentUnsavedReference[] {
    return referencedSelectors.map((selector) => ({
      clientReferenceId: selector.id,
      entity: {
        id: selector.id,
        type: "selector",
        target_id: selector.targetContentId,
        unsaved: selector.unsaved,
        ...selector.metadata,
      },
    }));
  }

  async buildSourceContentUnsavedReferenceForNoteSave(
    targetContentId: ContentEntity["id"],
  ): Promise<SaveContentUnsavedReference | undefined> {
    const targetEntity = resolveCachedContentEntityByAnyId(
      this.state,
      targetContentId,
    );
    if (!targetEntity) {
      return undefined;
    }

    if (
      targetEntity.unsaved !== true &&
      this.hasInFlightSourceContentSave(targetContentId) &&
      targetEntity.type !== "selector"
    ) {
      const { unsaved: _unsaved, ...entity } = targetEntity;
      return {
        clientReferenceId: targetContentId,
        entity: entity as SaveContentUnsavedReference["entity"],
      };
    }

    return this.buildCachedContentUnsavedReference({
      referenceId: targetContentId,
      entity: targetEntity,
    });
  }
}
