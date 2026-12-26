import { Effect } from "effect";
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
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cleanObject } from "@app/common/features/core/utils/clean-object";
import { ContentEntityMissingError } from "@app/common/features/core/utils/content/content-entity-missing-error";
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
import { pickChangedMetadata } from "../utils/pick-changed-metadata";

type SaveContentParams = {
  data: ContentEntity;
  userId?: string;
  now?: number;
};

type PageInteractionsLogicDeps = { storage: PageInteractionsStorage };

export class PageInteractionsLogic extends Logic<
  PageInteractionsLogicDeps,
  Record<string, never>
> {
  constructor(deps: PageInteractionsLogicDeps) {
    super({ deps, initialState: {} });
  }

  saveContentEntity = (
    params: SaveContentParams,
  ): Promise<{ contentEntityId: string; isNew: boolean }> =>
    runBoundaryEffect(this.saveContentEntityEffect(params));

  private saveContentEntityEffect(params: SaveContentParams) {
    return Effect.gen({ self: this }, function* () {
      const { storage } = this.deps;
      const { data, userId } = params;
      const { external_id: externalId } = data;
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
      }) =>
        Effect.promise(() =>
          storage.lookupContentEntityIdForSave(lookupParams),
        );

      // A caller-chosen ID can name a new row, a row the caller owns, an
      // unowned row, or a globally shared selector. For this check, a
      // globally shared selector owned by another user counts as unowned.
      // Only rows the caller owns can be patched.
      let isUnownedExistingRow = false as boolean;
      const contentEntityExistsForCaller = Effect.fnUntraced(function* (
        id: string,
        callerId: string,
      ) {
        const existing = yield* Effect.promise(() =>
          storage.getContentEntityOwnershipForSave(id),
        );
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
      });

      if (data.type === "pdf") {
        if (!externalId) {
          throw new Error("A PDF fingerprint is required");
        }
        const normalizedFingerprint = normalizePdfFingerprint(externalId);
        const isProvisionalPdfFingerprint =
          normalizedFingerprint.startsWith("provisional:");
        const deterministicPdfContentId = isProvisionalPdfFingerprint
          ? providedId
          : yield* Effect.promise(() =>
              mapPdfContentIdDeterministic({
                fingerprint: normalizedFingerprint,
              }),
            );
        if (
          isProvisionalPdfFingerprint &&
          !isUuidString(deterministicPdfContentId)
        ) {
          throw new Error("A provisional PDF ID must be a valid UUID");
        }
        const existingId = yield* lookup({
          type: "pdf",
          externalId: normalizedFingerprint,
        });
        contentEntityId = existingId ?? deterministicPdfContentId;
        isNewContent = !existingId;
        if (isNewContent && userId && isProvisionalPdfFingerprint) {
          yield* contentEntityExistsForCaller(contentEntityId, userId);
        }
      } else if (isSharedPublicWeb) {
        if (!externalId) {
          throw new Error(
            "external_id is required for shared public web content",
          );
        }
        contentEntityId = yield* Effect.promise(() =>
          mapPublicWebContentIdDeterministic({
            externalId,
          }),
        );
        const existingId = yield* lookup({ id: contentEntityId });
        isNewContent = !existingId;
      } else if (
        (data.type === "web" || data.type === "substack") &&
        externalId &&
        userId
      ) {
        contentEntityId = yield* Effect.promise(() =>
          mapUserOwnedContentIdDeterministic({
            userId,
            type: data.type,
            externalId,
          }),
        );
        const existingId = yield* lookup({ id: contentEntityId });
        isNewContent = !existingId;
      } else if (isSharedType) {
        if (!externalId) {
          throw new Error(
            `external_id is required for shared content type "${data.type}"`,
          );
        }
        const existingId = yield* lookup({
          type: data.type,
          externalId,
        });
        contentEntityId =
          existingId ??
          (yield* Effect.promise(() =>
            mapSharedContentIdDeterministic({
              type: data.type,
              externalId,
            }),
          ));
        isNewContent = !existingId;
      } else {
        const isSharedWebWithoutUser =
          !userId && (data.type === "web" || data.type === "substack");
        if (isSharedWebWithoutUser) {
          const existingId = externalId
            ? yield* lookup({ type: data.type, externalId })
            : undefined;
          if (existingId) {
            contentEntityId = existingId;
          } else {
            if (!isUuidString(providedId)) {
              throw new Error(
                "Valid UUID id is required to create shared web content without a user",
              );
            }
            contentEntityId = providedId;
            isNewContent =
              Boolean(externalId) || !(yield* lookup({ id: contentEntityId }));
          }
        } else if (!userId) {
          throw new Error(
            `userId is required for user-owned content type "${data.type}"`,
          );
        } else {
          const byExternalId = data.type !== "selector" && externalId;
          const existingId = byExternalId
            ? yield* lookup({
                type: data.type,
                userId,
                externalId: byExternalId,
              })
            : null;
          if (existingId) {
            contentEntityId = existingId;
          } else if (
            byExternalId &&
            isDeterministicUserOwnedContentType(data.type)
          ) {
            contentEntityId = yield* Effect.promise(() =>
              mapUserOwnedContentIdDeterministic({
                userId,
                type: data.type,
                externalId: byExternalId,
              }),
            );
            isNewContent = true;
          } else {
            if (!isUuidString(providedId)) {
              throw new Error(
                data.type === "selector"
                  ? "Valid UUID id is required to create user-owned selector content"
                  : `Valid UUID id is required to create user-owned content type "${data.type}"`,
              );
            }
            contentEntityId = providedId;
            isNewContent = !(yield* contentEntityExistsForCaller(
              contentEntityId,
              userId,
            ));
          }
        }
      }

      const metadata = { ...data } as Record<string, unknown>;
      const externalIdForStorage =
        data.type === "pdf"
          ? normalizePdfFingerprint(externalId ?? "")
          : externalId;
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
        yield* Effect.promise(() =>
          storage.createContentEntity({
            id: contentEntityId,
            type: data.type,
            externalId: externalIdForStorage,
            user_id: userId,
            metadata: normalizeContentEntityOriginDateFields(
              cleanObject(metadata),
            ),
            now: params.now ?? getContentEntityCreatedAt(data),
          }),
        );
      } else if (
        Object.keys(metadata).length > 0 &&
        !isExistingGlobalContentEntity
      ) {
        const existingEntity = yield* Effect.promise(() =>
          storage.getContentEntityMetadataForPatch(contentEntityId),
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
        yield* Effect.promise(() =>
          storage.updateContentEntityMetadataRecord({
            contentEntityId,
            type: data.type,
            previousMetadata: existingMetadata,
            writeKeys: Object.keys(metadata),
            metadata: {
              ...existingMetadata,
              ...metadata,
            },
            now: params.now,
          }),
        );
      }

      return { contentEntityId, isNew: isNewContent };
    }).pipe(Effect.uninterruptible);
  }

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

  patchContentEntityMetadata = (params: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  }): Promise<void> =>
    runBoundaryEffect(this.patchContentEntityMetadataEffect(params));

  private patchContentEntityMetadataEffect({
    contentEntityId,
    patch,
  }: {
    contentEntityId: string;
    patch: Record<string, unknown>;
  }): Effect.Effect<void, unknown> {
    const { storage } = this.deps;
    return Effect.gen(function* () {
      const entity = yield* Effect.tryPromise({
        try: () => storage.getContentEntityMetadataForPatch(contentEntityId),
        catch: (error) => error,
      });
      if (!entity) {
        return yield* Effect.fail(
          new ContentEntityMissingError(contentEntityId),
        );
      }

      const metadataPatch = pickChangedMetadata(entity.metadata, patch);
      if (Object.keys(metadataPatch).length === 0) return;
      yield* Effect.tryPromise({
        try: () =>
          storage.updateContentEntityMetadataPatch({
            contentEntityId,
            patch: metadataPatch,
          }),
        catch: (error) => error,
      });
    }).pipe(Effect.uninterruptible);
  }

  deleteAnnotationsForPage = (
    pageId: string,
    options: { user_id: string },
  ): Promise<{ ids: string[] }> =>
    this.runDeletion(options, (userId, persistence) =>
      deleteAnnotationsForPageWorkflow({ pageId, userId }, persistence),
    );

  deletePageForUser = (pageId: string, options: { user_id: string }) =>
    this.runDeletion(options, (userId, persistence) =>
      deletePageForUserWorkflow({ pageId, userId }, persistence),
    );

  deletePageEntityById = async (
    pageId: string,
    options: { user_id: string },
  ): Promise<void> => {
    await this.deletePageForUser(pageId, options);
  };

  deleteAnnotationByContentId = (
    annotationId: string,
    options: { user_id: string },
  ): Promise<void> =>
    this.runDeletion(options, (userId, persistence) =>
      isUuidString(annotationId)
        ? deleteAnnotationWorkflow(
            { annotationContentId: annotationId, userId },
            persistence,
          )
        : Effect.void,
    );

  deleteSelectorByContentId = (
    selectorId: string,
    options: { user_id: string },
  ): Promise<void> =>
    this.runDeletion(options, (userId, persistence) =>
      deleteSelectorWorkflow({ selectorId, userId }, persistence),
    );

  /** Runs a deletion for the signed-in user. The Storage callers need a Promise. */
  private runDeletion<Result>(
    options: { user_id: string },
    createDeletion: (
      userId: string,
      persistence: PageInteractionsDeletionPersistence,
    ) => Effect.Effect<Result>,
  ): Promise<Result> {
    return runBoundaryEffect(
      Effect.suspend(() =>
        createDeletion(
          this.deps.storage.getUserId(options),
          this.deletionPersistence(),
        ),
      ),
    );
  }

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
      deleteUserOwnedContentEntityRows: (input) =>
        this.deps.storage.deleteUserOwnedContentEntityRows(input),
      deletePageContentAndLibraryLink: (input) =>
        this.deps.storage.deletePageContentAndLibraryLink(input),
    };
  }
}
