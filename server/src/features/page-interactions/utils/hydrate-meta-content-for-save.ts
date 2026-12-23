import type {
  FacebookContentEntity,
  FunctionHandlerDeps,
  InstagramContentEntity,
  InstagramProfileContentEntity,
} from "./save-content-entity-shared";
import type {
  SaveContentHydration,
  SaveContentHydrationInput,
} from "./save-content-hydration-types";

type MetaHydrationDeps = {
  deps: FunctionHandlerDeps;
};

export async function hydrateFacebookPostForSave(
  params: SaveContentHydrationInput & MetaHydrationDeps,
): Promise<SaveContentHydration> {
  const { payload, externalId, existingEntity, authUserId, deps } = params;
  const incomingFacebookEntity = payload.data as Partial<FacebookContentEntity>;
  const hasHydratedFacebookMetadata =
    typeof incomingFacebookEntity.post_id === "string" &&
    incomingFacebookEntity.post_id.trim().length > 0 &&
    typeof incomingFacebookEntity.author_id === "string" &&
    incomingFacebookEntity.author_id.trim().length > 0 &&
    typeof incomingFacebookEntity.author_name === "string" &&
    incomingFacebookEntity.author_name.trim().length > 0 &&
    typeof incomingFacebookEntity.text === "string" &&
    Array.isArray(incomingFacebookEntity.media);
  if (existingEntity?.type === "facebook") {
    return { entityData: existingEntity };
  }
  if (hasHydratedFacebookMetadata) {
    return { entityData: incomingFacebookEntity };
  }

  const sourceUrl = deps.socialSaveWorkflow.resolveFacebookSourceUrl(
    payload.data as Partial<FacebookContentEntity> & {
      url?: string;
    },
  );
  const facebookData = await deps.socialSaveWorkflow.getFacebookPostData({
    deps,
    sourceUrl,
    sourceExternalId: typeof externalId === "string" ? externalId : undefined,
  });
  const storedEntity =
    await deps.storage.pageInteractions.getContentEntityByExternalId(
      facebookData.external_id as string,
      authUserId,
    );
  return {
    entityData: deps.socialSaveWorkflow.mergeFacebookEntityForSave({
      existingEntity: storedEntity?.type === "facebook" ? storedEntity : null,
      incomingEntity: facebookData,
    }),
  };
}

export async function hydrateInstagramPostForSave(
  params: SaveContentHydrationInput & {
    deps: Pick<FunctionHandlerDeps, "socialSaveWorkflow" | "storage">;
  },
): Promise<SaveContentHydration> {
  const { payload, externalId, existingEntity, authUserId, deps } = params;
  if (existingEntity?.type === "instagram") {
    return { entityData: existingEntity };
  }

  const incomingInstagramEntity =
    payload.data as Partial<InstagramContentEntity>;
  const instagramData = await deps.socialSaveWorkflow.getInstagramPostData({
    sourceUrl: incomingInstagramEntity.url,
    shortcode: typeof externalId === "string" ? externalId : undefined,
    kind: incomingInstagramEntity.instagram_kind,
    existingEntity: incomingInstagramEntity,
  });
  const storedEntity =
    await deps.storage.pageInteractions.getContentEntityByExternalId(
      instagramData.external_id as string,
      authUserId,
    );
  return {
    entityData:
      storedEntity?.type === "instagram" ? storedEntity : instagramData,
  };
}

export async function hydrateInstagramProfileForSave(
  params: Omit<SaveContentHydrationInput, "externalId"> & {
    externalId: string;
    deps: Pick<FunctionHandlerDeps, "socialSaveWorkflow">;
  },
): Promise<SaveContentHydration> {
  const { payload, externalId, existingEntity, deps } = params;
  const existingInstagramProfileEntity =
    existingEntity?.type === "instagramProfile" ? existingEntity : null;
  const incomingInstagramProfileEntity =
    payload.data as Partial<InstagramProfileContentEntity>;
  const shouldFetchInstagramProfile =
    !existingInstagramProfileEntity ||
    !existingInstagramProfileEntity.author_name?.trim() ||
    !existingInstagramProfileEntity.description?.trim() ||
    !Array.isArray(existingInstagramProfileEntity.media) ||
    existingInstagramProfileEntity.media.length === 0;
  if (!shouldFetchInstagramProfile) {
    return { entityData: existingInstagramProfileEntity };
  }

  const instagramProfileData =
    await deps.socialSaveWorkflow.getInstagramProfileData({
      sourceUrl:
        typeof incomingInstagramProfileEntity.url === "string"
          ? incomingInstagramProfileEntity.url
          : undefined,
      handle: externalId,
      existingEntity:
        existingInstagramProfileEntity ?? incomingInstagramProfileEntity,
    });
  if (!existingInstagramProfileEntity) {
    return { entityData: instagramProfileData };
  }
  const entityData = {
    ...existingInstagramProfileEntity,
    ...instagramProfileData,
    id: existingInstagramProfileEntity.id,
  };
  return { entityData, metadataToRefresh: entityData };
}
