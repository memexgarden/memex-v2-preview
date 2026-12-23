import type { ContentTypeRenderParams } from "./render-spec";
import { mapSharedContentIdDeterministicSync } from "@app/common/features/core/utils/content/content-id-policy";
import type { LinkedInContentEntity } from "@app/common/features/page-interactions/types";
import { normalizeSocialAccountHandle } from "@app/common/features/social-media/utils/profile-assets";
import { getPublicAssetUrl } from "@app/common/features/image-support/utils/image-url";

export const getLinkedInStoredAuthorAvatarUrl = (
  authorHandle: string | undefined,
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"],
): string | undefined => {
  const normalizedHandle = normalizeSocialAccountHandle(authorHandle);
  return normalizedHandle
    ? getPublicAssetUrl(
        {
          path: `images/avatars/linkedin/${normalizedHandle}`,
        },
        runtimeConfig,
      )
    : undefined;
};
const getLinkedInStoredProfileAvatarUrl = (
  profileContentEntityId: string | undefined,
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"],
): string | undefined =>
  profileContentEntityId
    ? getPublicAssetUrl(
        {
          path: `images/avatars/linkedin-profile/${profileContentEntityId}`,
        },
        runtimeConfig,
      )
    : undefined;
const getLinkedInProfileExternalId = (
  entity: Pick<
    LinkedInContentEntity,
    "author_url" | "author_id" | "author_handle"
  >,
): string | undefined =>
  entity.author_url?.trim() ||
  entity.author_id?.trim() ||
  entity.author_handle?.trim() ||
  undefined;
const getLinkedInProfileContentEntityId = (
  entity: Pick<
    LinkedInContentEntity,
    "author_url" | "author_id" | "author_handle"
  >,
): string | undefined => {
  const externalId = getLinkedInProfileExternalId(entity);
  if (!externalId) {
    return undefined;
  }
  try {
    return mapSharedContentIdDeterministicSync({
      type: "linkedinProfile",
      externalId,
    });
  } catch {
    return undefined;
  }
};
export const getLinkedInPostProfileAvatarUrl = (
  entity: LinkedInContentEntity,
  runtimeConfig: ContentTypeRenderParams["runtimeConfig"],
): string | undefined =>
  getLinkedInStoredProfileAvatarUrl(
    getLinkedInProfileContentEntityId(entity),
    runtimeConfig,
  );
