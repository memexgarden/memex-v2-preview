import { Logic } from "@app/common/features/core/logic/logic";
import type { PageInteractionsStorage } from "../storage/page-interactions-storage";
import {
  deleteAnnotationWorkflow,
  deleteAnnotationsForPageWorkflow,
  deletePageForUserWorkflow,
  deleteSelectorWorkflow,
  type PageInteractionsDeletionPersistence,
} from "../utils/deletion-workflows";
import {
  saveUserLibraryReferenceWorkflow,
  upsertContentEntityRelationshipWorkflow,
} from "../utils/relationship-workflows";
import {
  saveSelectorWorkflow,
  updateSelectorWorkflow,
} from "../utils/selector-workflows";
import { saveUserLibraryEntryWorkflow } from "../utils/user-library-workflows";
import type {
  ContentEntity,
  PageEntity,
  SelectorEntity,
} from "@app/common/features/page-interactions/types";
import { assertAuthenticatedUserId } from "@app/common/features/core/database/auth-assertion";
import { cleanObject } from "@app/common/features/core/utils/clean-object";
import { normalizeContentEntityOriginDateFields } from "@app/common/features/core/utils/content/content-entity-origin-date";
import { getContentEntityCreatedAt } from "@app/common/features/page-interactions/utils/content-entity-created-at";
import {
  isDeterministicUserOwnedContentType,
  isSharedContentType,
  isUuidString,
  mapPdfContentIdDeterministic,
  mapPublicWebContentIdDeterministic,
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
  normalizePdfFingerprint,
} from "@app/common/features/core/utils/content/content-id-policy";
import { isGloballySharedUserSelector } from "@app/common/features/page-interactions/utils/is-globally-shared-user-selector";
import { preserveGeneratedMedia } from "../utils/preserve-generated-media";

type WorkflowStorage = PageInteractionsStorage;

type PageInteractionsLogicDeps = { storage: WorkflowStorage };

export class PageInteractionsLogic extends Logic<
  PageInteractionsLogicDeps,
  Record<string, never>
> {
  constructor(deps: PageInteractionsLogicDeps) {
    super({ deps, initialState: {} });
  }

  saveContentEntity = async (params: {
    data: ContentEntity;
    userId?: string;
    now?: number;
  }): Promise<{ contentEntityId: string; isNew: boolean }> => {
    const { data } = params;
    const userId = params.userId;
    let contentEntityId: string;
    let isNewContent = false;

    const isSharedType = isSharedContentType(data.type);
    const dataWithIds = data as ContentEntity & {
      content_id?: string;
      contentEntityId?: string;
    };
    const providedId =
      dataWithIds.id ||
      dataWithIds.content_id ||
      dataWithIds.contentEntityId ||
      "";
    const isSharedPublicWeb =
      data.type === "web" &&
      (data as Partial<PageEntity>).public_web_scope === "shared-public-web";

    const lookup = (lookupParams: {
      id?: string;
      type?: ContentEntity["type"];
      externalId?: string;
      userId?: string;
    }) => this.deps.storage.lookupContentEntityIdForSave(lookupParams);

    // A caller-chosen ID can name a new row, a row the caller owns, an
    // unowned row, or a globally shared selector. For this check, a
    // globally shared selector owned by another user counts as unowned.
    // Only rows the caller owns can be patched.
    let isUnownedExistingRow = false as boolean;
    const contentEntityExistsForCaller = async (
      id: string,
      callerId: string,
    ): Promise<boolean> => {
      const existing =
        await this.deps.storage.getContentEntityOwnershipForSave(id);
      if (!existing) {
        return false;
      }
      isUnownedExistingRow =
        existing.user_id == null ||
        (existing.user_id !== callerId &&
          isGloballySharedUserSelector({
            type: existing.type,
            metadata: existing.metadata as Record<string, unknown>,
          }));
      if (
        existing.type !== data.type ||
        (existing.user_id !== callerId && !isUnownedExistingRow)
      ) {
        throw new Error(`Content entity ${id} cannot be saved`);
      }
      return true;
    };

    if (data.type === "pdf") {
      if (!data.external_id) {
        throw new Error("A PDF fingerprint is required");
      }
      const normalizedFingerprint = normalizePdfFingerprint(data.external_id);
      const isProvisionalPdfFingerprint =
        normalizedFingerprint.startsWith("provisional:");
      const deterministicPdfContentId = isProvisionalPdfFingerprint
        ? providedId
        : await mapPdfContentIdDeterministic({
            fingerprint: normalizedFingerprint,
          });
      if (
        isProvisionalPdfFingerprint &&
        !isUuidString(deterministicPdfContentId)
      ) {
        throw new Error("A provisional PDF ID must be a valid UUID");
      }
      const existingId = await lookup({
        type: "pdf",
        externalId: normalizedFingerprint,
      });
      contentEntityId = existingId ?? deterministicPdfContentId;
      isNewContent = !existingId;
      if (isNewContent && userId && isProvisionalPdfFingerprint) {
        await contentEntityExistsForCaller(contentEntityId, userId);
      }
    } else if (isSharedPublicWeb) {
      if (!data.external_id) {
        throw new Error(
          "external_id is required for shared public web content",
        );
      }
      contentEntityId = await mapPublicWebContentIdDeterministic({
        externalId: data.external_id,
      });
      const existingId = await lookup({ id: contentEntityId });
      isNewContent = !existingId;
    } else if (
      (data.type === "web" || data.type === "substack") &&
      data.external_id &&
      userId
    ) {
      contentEntityId = await mapUserOwnedContentIdDeterministic({
        userId,
        type: data.type,
        externalId: data.external_id,
      });
      const existingId = await lookup({ id: contentEntityId });
      isNewContent = !existingId;
    } else if (isSharedType) {
      if (!data.external_id) {
        throw new Error(
          `external_id is required for shared content type "${data.type}"`,
        );
      }
      const existingId = await lookup({
        type: data.type,
        externalId: data.external_id,
      });
      contentEntityId =
        existingId ??
        (await mapSharedContentIdDeterministic({
          type: data.type,
          externalId: data.external_id,
        }));
      isNewContent = !existingId;
    } else {
      const isSharedWebWithoutUser =
        !userId && (data.type === "web" || data.type === "substack");
      if (isSharedWebWithoutUser) {
        if (data.external_id) {
          const existingId = await lookup({
            type: data.type,
            externalId: data.external_id,
          });
          if (existingId) {
            contentEntityId = existingId;
          } else {
            if (!isUuidString(providedId)) {
              throw new Error(
                "Valid UUID id is required to create shared web content without a user",
              );
            }
            contentEntityId = providedId;
            isNewContent = true;
          }
        } else {
          if (!isUuidString(providedId)) {
            throw new Error(
              "Valid UUID id is required to create shared web content without a user",
            );
          }
          contentEntityId = providedId;
          isNewContent = !(await lookup({ id: contentEntityId }));
        }
      } else if (!userId) {
        throw new Error(
          `userId is required for user-owned content type "${data.type}"`,
        );
      } else if (data.type === "selector") {
        if (!isUuidString(providedId)) {
          throw new Error(
            "Valid UUID id is required to create user-owned selector content",
          );
        }
        contentEntityId = providedId;
        isNewContent = !(await contentEntityExistsForCaller(
          contentEntityId,
          userId,
        ));
      } else if (data.external_id) {
        const existingId = await lookup({
          type: data.type,
          userId,
          externalId: data.external_id,
        });
        if (existingId) {
          contentEntityId = existingId;
        } else if (isDeterministicUserOwnedContentType(data.type)) {
          contentEntityId = await mapUserOwnedContentIdDeterministic({
            userId,
            type: data.type,
            externalId: data.external_id,
          });
          isNewContent = true;
        } else {
          if (!isUuidString(providedId)) {
            throw new Error(
              `Valid UUID id is required to create user-owned content type "${data.type}"`,
            );
          }
          contentEntityId = providedId;
          isNewContent = !(await contentEntityExistsForCaller(
            contentEntityId,
            userId,
          ));
        }
      } else {
        if (!isUuidString(providedId)) {
          throw new Error(
            `Valid UUID id is required to create user-owned content type "${data.type}"`,
          );
        }
        contentEntityId = providedId;
        isNewContent = !(await contentEntityExistsForCaller(
          contentEntityId,
          userId,
        ));
      }
    }

    const metadata = { ...data } as Record<string, unknown>;
    const externalIdForStorage =
      data.type === "pdf"
        ? normalizePdfFingerprint(data.external_id ?? "")
        : data.external_id;
    if (data.type === "pdf") {
      metadata.canonical_fingerprint = externalIdForStorage;
    }
    delete metadata.id;
    delete metadata.type;
    delete metadata.external_id;
    delete metadata.user_id;
    delete metadata.created_at;
    delete metadata.updated_at;
    delete metadata.tag_ids;
    delete metadata.reference_content_ids;
    delete metadata.full_text;

    const isExistingGlobalContentEntity =
      !isNewContent &&
      (isUnownedExistingRow ||
        isSharedType ||
        data.type === "pdf" ||
        isSharedPublicWeb ||
        isGloballySharedUserSelector({
          type: data.type,
          metadata,
        }));

    if (isNewContent) {
      await this.deps.storage.createContentEntity({
        id: contentEntityId,
        type: data.type,
        externalId: externalIdForStorage,
        user_id: userId,
        metadata: normalizeContentEntityOriginDateFields(cleanObject(metadata)),
        now: params.now ?? getContentEntityCreatedAt(data),
      });
    } else if (
      Object.keys(metadata).length > 0 &&
      !isExistingGlobalContentEntity
    ) {
      const existingEntity =
        await this.deps.storage.getContentEntityMetadataForPatch(
          contentEntityId,
        );
      if (!existingEntity) {
        throw new Error(`Content entity not found for id ${contentEntityId}`);
      }
      const existingMetadata =
        existingEntity.metadata &&
        typeof existingEntity.metadata === "object" &&
        !Array.isArray(existingEntity.metadata)
          ? (existingEntity.metadata as Record<string, unknown>)
          : {};
      await this.deps.storage.updateContentEntityMetadataRecord({
        contentEntityId,
        type: data.type,
        previousMetadata: existingMetadata,
        writeKeys: Object.keys(metadata),
        metadata: {
          ...existingMetadata,
          ...metadata,
        },
        now: params.now,
      });
    }

    return { contentEntityId, isNew: isNewContent };
  };

  saveUserLibraryEntry = async (params: {
    userId: string;
    contentEntityId: string;
    userLibraryId?: string;
    now?: number;
    chargeMicros?: number;
  }): Promise<{ libraryId: string; isNew: boolean }> =>
    saveUserLibraryEntryWorkflow(params, {
      findByContentId: (input) =>
        this.deps.storage.getUserLibraryEntryIdForContentId(input),
      create: (input) =>
        this.deps.storage.createUserLibraryEntry({
          user_id: input.userId,
          userLibraryId: input.userLibraryId,
          contentEntityId: input.contentEntityId,
          now: input.now,
          chargeMicros: input.chargeMicros,
        }),
    });

  saveUserLibraryReference = async (params: {
    userId: string;
    sourceLibraryId: string;
    targetLibraryId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  }): Promise<void> =>
    saveUserLibraryReferenceWorkflow(params, this.relationshipPersistence());

  upsertContentEntityRelationship = async (params: {
    sourceContentId: string;
    targetContentId: string;
    relationshipType?: "reference" | "reply" | "chunks" | "selector" | null;
    replaceExistingTargets?: boolean;
  }): Promise<void> =>
    upsertContentEntityRelationshipWorkflow(
      params,
      this.relationshipPersistence(),
    );

  saveSelector = async (params: {
    userId: string;
    selector: SelectorEntity;
  }): Promise<void> => {
    const userId = assertAuthenticatedUserId(params.userId);
    await saveSelectorWorkflow({
      selector: params.selector,
      userId,
      metadata: this.deps.storage.selectorToMetadata(params.selector),
      persistence: {
        upsertSelector: (input) =>
          this.deps.storage.upsertSelectorRecord(input),
        updateSelector: (input) =>
          this.deps.storage.updateSelectorRecord(input),
        setUserSelectorColor: (input) =>
          this.deps.storage.setUserSelectorColor(input),
        saveUserLibraryEntry: async (input) => {
          await this.saveUserLibraryEntry({
            userId: input.userId,
            contentEntityId: input.contentEntityId,
            userLibraryId: input.userLibraryId,
          });
        },
        deleteOutgoingRelationships: (selectorId) =>
          this.deps.storage.deleteSelectorOutgoingRelationships(selectorId),
        resolveContentEntityIdForUser: (input) =>
          this.deps.storage.resolveContentEntityIdForUser(input),
        writeTargetRelationship: (input) =>
          this.deps.storage.writeSelectorTargetRelationship(input),
      },
    });
  };

  updateSelector = async (params: {
    userId: string;
    selector: SelectorEntity;
  }): Promise<void> => {
    const userId = assertAuthenticatedUserId(params.userId);
    await updateSelectorWorkflow({
      selector: params.selector,
      userId,
      metadata: this.deps.storage.selectorToMetadata(params.selector),
      persistence: {
        upsertSelector: (input) =>
          this.deps.storage.upsertSelectorRecord(input),
        updateSelector: (input) =>
          this.deps.storage.updateSelectorRecord(input),
        setUserSelectorColor: (input) =>
          this.deps.storage.setUserSelectorColor(input),
        saveUserLibraryEntry: async (input) => {
          await this.saveUserLibraryEntry({
            userId: input.userId,
            contentEntityId: input.contentEntityId,
            userLibraryId: input.userLibraryId,
          });
        },
        deleteOutgoingRelationships: (selectorId) =>
          this.deps.storage.deleteSelectorOutgoingRelationships(selectorId),
        resolveContentEntityIdForUser: (input) =>
          this.deps.storage.resolveContentEntityIdForUser(input),
        writeTargetRelationship: (input) =>
          this.deps.storage.writeSelectorTargetRelationship(input),
      },
    });
  };

  patchContentEntityMetadata = async (params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  }): Promise<void> => {
    const entity = await this.deps.storage.getContentEntityMetadataForPatch(
      params.contentEntityId,
    );
    if (!entity) {
      throw new Error(
        `Content entity not found for id ${params.contentEntityId}`,
      );
    }

    const currentMetadata =
      entity.metadata &&
      typeof entity.metadata === "object" &&
      !Array.isArray(entity.metadata)
        ? { ...(entity.metadata as Record<string, unknown>) }
        : {};
    const metadataPatch: Record<string, unknown> = {};
    for (const [key, patchValue] of Object.entries(params.patch ?? {})) {
      if (patchValue === undefined) continue;
      const existingValue = currentMetadata[key];
      const nextValue =
        key === "media"
          ? preserveGeneratedMedia(existingValue, patchValue)
          : patchValue;
      if (JSON.stringify(existingValue) !== JSON.stringify(nextValue)) {
        metadataPatch[key] = nextValue;
      }
    }
    if (Object.keys(metadataPatch).length === 0) return;
    await this.deps.storage.updateContentEntityMetadataPatch({
      contentEntityId: params.contentEntityId,
      patch: metadataPatch,
    });
  };

  deleteAnnotationsForPage = async (
    pageId: string,
    options: { user_id: string },
  ): Promise<{ ids: string[] }> => {
    const userId = await this.deps.storage.getUserId(options);
    return deleteAnnotationsForPageWorkflow(
      { pageId, userId },
      this.deletionPersistence(),
    );
  };

  deletePageForUser = async (pageId: string, options: { user_id: string }) => {
    const userId = await this.deps.storage.getUserId(options);
    return deletePageForUserWorkflow(
      { pageId, userId },
      this.deletionPersistence(),
    );
  };

  deletePageEntityById = async (
    pageId: string,
    options: { user_id: string },
  ): Promise<void> => {
    await this.deletePageForUser(pageId, options);
  };

  deleteAnnotationByContentId = async (
    annotationId: string,
    options: { user_id: string },
  ): Promise<void> => {
    const userId = await this.deps.storage.getUserId(options);
    if (!isUuidString(annotationId)) return;
    await deleteAnnotationWorkflow(
      { annotationContentId: annotationId, userId },
      this.deletionPersistence(),
    );
  };

  deleteSelectorByContentId = async (
    selectorId: string,
    options: { user_id: string },
  ): Promise<void> => {
    const userId = await this.deps.storage.getUserId(options);
    await deleteSelectorWorkflow(
      { selectorId, userId },
      this.deletionPersistence(),
    );
  };

  private relationshipPersistence() {
    return {
      resolveContentEntityIdForUser: (input: {
        userId: string;
        idOrContentId: string;
      }) => this.deps.storage.resolveContentEntityIdForUser(input),
      upsertRelationship: this.deps.storage.upsertContentEntityRelationshipRow,
    };
  }

  private deletionPersistence(): PageInteractionsDeletionPersistence {
    return {
      resolveContentEntityIdForUser: (input) =>
        this.deps.storage.resolveContentEntityIdForUser(input),
      lookupUserLibraryRowByAnyId: (input) =>
        this.deps.storage.lookupUserLibraryRowByAnyId(input),
      getUserOwnedAnnotationIdsForPage: (input) =>
        this.deps.storage.getUserOwnedAnnotationIdsForPage(input),
      getUserOwnedSelectorIdsForDeletedAnnotations: (input) =>
        this.deps.storage.getUserOwnedSelectorIdsForDeletedAnnotations(input),
      deleteUserLibraryLinksForContentIds: (input) =>
        this.deps.storage.deleteUserLibraryLinksForContentIds(input),
      deleteRelationshipsForContentIds: (input) =>
        this.deps.storage.deleteRelationshipsForContentIds(input),
      deleteUserOwnedContentEntityRows: (input) =>
        this.deps.storage.deleteUserOwnedContentEntityRows(input),
      deletePageContentAndLibraryLink: (input) =>
        this.deps.storage.deletePageContentAndLibraryLink(input),
      getUserOwnedSelectorIdsReferencedByAnnotation: (input) =>
        this.deps.storage.getUserOwnedSelectorIdsReferencedByAnnotation(input),
      deleteRelationshipsBySourceId: (input) =>
        this.deps.storage.deleteRelationshipsBySourceId(input),
      deleteRelationshipsByTargetId: (input) =>
        this.deps.storage.deleteRelationshipsByTargetId(input),
      deleteUserLibraryEntry: (input) =>
        this.deps.storage.deleteUserLibraryLinksForContentIds({
          userId: input.userId,
          contentIds: [input.contentId],
        }),
      getSelectorIdsWithNoNonAnchorReferences: (input) =>
        this.deps.storage.getSelectorIdsWithNoNonAnchorReferences(input),
    };
  }
}
