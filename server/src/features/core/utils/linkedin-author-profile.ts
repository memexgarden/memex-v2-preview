import type {
  LinkedInContentEntity,
  LinkedInProfileContentEntity,
} from "@app/common/features/page-interactions/types";

function getPreferredString(
  ...values: Array<string | undefined | null>
): string | undefined {
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return undefined;
}

/** The profile entity of the author of a LinkedIn post, when the post names one. */
export function buildLinkedInProfileSaveEntity(
  metadata: Partial<LinkedInContentEntity>,
):
  | (Partial<LinkedInProfileContentEntity> & {
      type: "linkedinProfile";
      external_id: string;
    })
  | null {
  const externalId = getPreferredString(
    metadata.author_url,
    metadata.author_id,
    metadata.author_handle,
  );
  const authorName = getPreferredString(metadata.author_name);

  if (!externalId || !authorName) {
    return null;
  }

  const authorAvatarUrl = getPreferredString(metadata.author_avatar_url);
  const media = authorAvatarUrl
    ? [{ type: "avatar" as const, original_url: authorAvatarUrl }]
    : undefined;

  return {
    type: "linkedinProfile",
    external_id: externalId,
    title: authorName,
    author_name: authorName,
    ...(metadata.author_handle?.trim()
      ? { author_handle: metadata.author_handle.trim() }
      : {}),
    ...(metadata.author_id?.trim()
      ? { author_id: metadata.author_id.trim() }
      : {}),
    ...(metadata.author_url?.trim() ? { url: metadata.author_url.trim() } : {}),
    ...(authorAvatarUrl ? { author_avatar_url: authorAvatarUrl } : {}),
    ...(metadata.author_follower_count != null
      ? { follower_count: metadata.author_follower_count }
      : {}),
    ...(media ? { media } : {}),
  };
}
