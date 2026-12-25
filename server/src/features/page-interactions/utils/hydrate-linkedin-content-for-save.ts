import { Effect } from "effect";
import { attempt } from "../../core/utils/attempt";
import { getPreferredString } from "./get-preferred-string";
import { getReturnedContentEntityId } from "~/features/core/utils/get-returned-content-entity-id";
import { getSavedContentEntities } from "./get-saved-content-entities";
import type {
  FunctionHandlerDeps,
  LinkedInCompanyContentEntity,
  LinkedInContentEntity,
  LinkedInProfileContentEntity,
} from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";

type LinkedInHydrationDeps = Pick<
  FunctionHandlerDeps,
  | "pageInteractionsRuntimeWorkflow"
  | "services"
  | "socialSaveWorkflow"
  | "storage"
>;

export function hydrateLinkedInPostForSave(
  params: SaveContentHydrationInput & { deps: LinkedInHydrationDeps },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, existingEntity, authUserId, deps } = params;
    const { storage } = deps;
    const existingLinkedInEntity =
      existingEntity?.type === "linkedin"
        ? (existingEntity as LinkedInContentEntity)
        : null;
    const incomingLinkedInEntity =
      payload.data as Partial<LinkedInContentEntity> & {
        quoted_post_url?: unknown;
      };
    const incomingLinkedInUrl = getPreferredString(incomingLinkedInEntity.url);
    const incomingQuotedLinkedInPostUrl = getPreferredString(
      incomingLinkedInEntity.quoted_post_url,
    );
    const shouldFetchLinkedInPost =
      incomingLinkedInUrl != null ||
      !existingLinkedInEntity ||
      !existingLinkedInEntity.text?.trim() ||
      !existingLinkedInEntity.author_name?.trim();
    if (!shouldFetchLinkedInPost) {
      const storedQuotedLinkedInPostEntity = yield* attempt(() =>
        storage.pageInteractions.loadStoredQuotedLinkedInPost(
          existingLinkedInEntity?.quote_post,
        ),
      );
      return {
        entityData: existingLinkedInEntity,
        ...(storedQuotedLinkedInPostEntity
          ? { fetchedEntities: [storedQuotedLinkedInPostEntity] }
          : {}),
      };
    }

    const sourceUrl =
      incomingLinkedInUrl ??
      (typeof externalId === "string"
        ? getPreferredString(
            externalId.startsWith("linkedIn:")
              ? `https://www.linkedin.com/feed/update/${externalId.replace(/^linkedIn:/, "")}/`
              : externalId,
          )
        : undefined);
    if (!sourceUrl) {
      return yield* Effect.fail(new Error("LinkedIn post URL is required"));
    }

    const linkedInPostData = yield* attempt(() =>
      deps.socialSaveWorkflow.getLinkedInPostSaveData(
        sourceUrl,
        deps.services.linkedIn,
      ),
    );
    const quotedLinkedInPostSave = yield* attempt(() =>
      deps.pageInteractionsRuntimeWorkflow.saveQuotedLinkedInPostViaSaveFlow({
        quotedPostUrl:
          linkedInPostData.quotedPostUrl ?? incomingQuotedLinkedInPostUrl,
        parentPostUrl: linkedInPostData.entity.url ?? sourceUrl,
        parentPostExternalId: linkedInPostData.entity.external_id,
        ancestorPostUrls: payload.linkedInQuoteAncestorUrls,
        saveContentEntity: params.saveReferencedContent,
      }),
    );
    const quotedLinkedInPostContentEntityId = quotedLinkedInPostSave
      ? getReturnedContentEntityId(quotedLinkedInPostSave.entity)
      : null;
    const canonicalExistingEntity =
      linkedInPostData.entity.external_id &&
      linkedInPostData.entity.external_id !==
        existingLinkedInEntity?.external_id
        ? yield* attempt(() =>
            storage.pageInteractions.getContentEntityByExternalId(
              linkedInPostData.entity.external_id,
              authUserId,
            ),
          )
        : existingLinkedInEntity;
    const linkedInPostEntity = {
      ...linkedInPostData.entity,
      ...(quotedLinkedInPostContentEntityId
        ? { quote_post: quotedLinkedInPostContentEntityId }
        : {}),
    };
    return {
      entityData:
        canonicalExistingEntity?.type === "linkedin"
          ? {
              ...canonicalExistingEntity,
              ...linkedInPostEntity,
              id: canonicalExistingEntity.id,
            }
          : linkedInPostEntity,
      ...(quotedLinkedInPostSave
        ? { fetchedEntities: getSavedContentEntities(quotedLinkedInPostSave) }
        : {}),
    };
  });
}

export function hydrateLinkedInCompanyForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: LinkedInHydrationDeps;
  },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, existingEntity, authUserId, deps } = params;
    const existingLinkedInCompanyEntity =
      existingEntity?.type === "linkedinCompany"
        ? (existingEntity as LinkedInCompanyContentEntity)
        : null;
    const incomingLinkedInCompanyEntity =
      payload.data as Partial<LinkedInCompanyContentEntity>;
    const sourceUrl =
      getPreferredString(incomingLinkedInCompanyEntity.url) ??
      getPreferredString(incomingLinkedInCompanyEntity.canonical_url) ??
      getPreferredString(externalId);
    if (!sourceUrl) {
      return yield* Effect.fail(new Error("LinkedIn company URL is required"));
    }

    const fetchedLinkedInCompany = yield* attempt(() =>
      deps.socialSaveWorkflow.getLinkedInCompanySaveData(
        sourceUrl,
        deps.services.linkedIn,
      ),
    );
    const canonicalExistingEntity =
      fetchedLinkedInCompany.external_id !== externalId
        ? yield* attempt(() =>
            deps.storage.pageInteractions.getContentEntityByExternalId(
              fetchedLinkedInCompany.external_id,
              authUserId,
            ),
          )
        : existingLinkedInCompanyEntity;
    const storedLinkedInCompanyEntity =
      canonicalExistingEntity?.type === "linkedinCompany"
        ? (canonicalExistingEntity as LinkedInCompanyContentEntity)
        : existingLinkedInCompanyEntity;
    return {
      entityData: {
        ...(storedLinkedInCompanyEntity ?? {}),
        ...incomingLinkedInCompanyEntity,
        ...fetchedLinkedInCompany,
        ...(storedLinkedInCompanyEntity
          ? { id: storedLinkedInCompanyEntity.id }
          : {}),
      },
    };
  });
}

export function hydrateLinkedInProfileForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: LinkedInHydrationDeps;
  },
): Effect.Effect<SaveContentHydration, unknown> {
  return Effect.gen(function* () {
    const { payload, externalId, existingEntity, authUserId, deps } = params;
    const existingLinkedInProfileEntity =
      existingEntity?.type === "linkedinProfile"
        ? (existingEntity as LinkedInProfileContentEntity)
        : null;
    const incomingLinkedInProfileEntity =
      payload.data as Partial<LinkedInProfileContentEntity>;
    const sourceUrl = getPreferredString(incomingLinkedInProfileEntity.url);
    const shouldFetchLinkedInProfile =
      sourceUrl != null &&
      (!existingLinkedInProfileEntity ||
        !existingLinkedInProfileEntity.author_name?.trim() ||
        !existingLinkedInProfileEntity.description?.trim() ||
        !Array.isArray(existingLinkedInProfileEntity.media) ||
        existingLinkedInProfileEntity.media.length === 0);

    if (!shouldFetchLinkedInProfile) {
      if (!existingLinkedInProfileEntity) {
        return { entityData: payload.data };
      }
      const entityData = {
        ...existingLinkedInProfileEntity,
        ...incomingLinkedInProfileEntity,
        id: existingLinkedInProfileEntity.id,
      };
      return { entityData, metadataToRefresh: entityData };
    }

    const fetchedLinkedInProfile = yield* attempt(() =>
      deps.socialSaveWorkflow.getLinkedInProfileSaveData(
        sourceUrl,
        deps.services.linkedIn,
      ),
    );
    const canonicalExistingEntity =
      fetchedLinkedInProfile.external_id !== externalId
        ? yield* attempt(() =>
            deps.storage.pageInteractions.getContentEntityByExternalId(
              fetchedLinkedInProfile.external_id,
              authUserId,
            ),
          )
        : existingLinkedInProfileEntity;
    const storedLinkedInProfileEntity =
      canonicalExistingEntity?.type === "linkedinProfile"
        ? (canonicalExistingEntity as LinkedInProfileContentEntity)
        : existingLinkedInProfileEntity;
    const entityData = {
      ...(storedLinkedInProfileEntity ?? {}),
      ...incomingLinkedInProfileEntity,
      ...fetchedLinkedInProfile,
      ...(storedLinkedInProfileEntity
        ? { id: storedLinkedInProfileEntity.id }
        : {}),
    };
    return {
      entityData,
      ...(storedLinkedInProfileEntity ? { metadataToRefresh: entityData } : {}),
    };
  });
}
