import type { FunctionHandlerDeps } from "../../core/handlers/types";
import type {
  AvatarMediaEntry,
  TweetContentEntity,
  TwitterProfileContentEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeTwitterHandle } from "@app/common/features/social-media/utils/normalize-twitter-handle";
import { extractMentionedTwitterHandles } from "~/features/core/utils/extract-mentioned-twitter-handles";
import type { TwitterSpeakerContext } from "./enrich-tweet-videos-with-transcripts";
import { getTwitterAvatarAssetPath } from "./image-assets";
import type { TwitterContentEnrichmentCollaborators } from "./content-enrichment";
import type { SaveContentProvider } from "@app/common/features/page-interactions/handlers/types";

export type MentionedTwitterProfilesResult = {
  profiles: NonNullable<TwitterSpeakerContext["mentionedProfiles"]>;
  updated: boolean;
};

function mapTwitterProfileSpeakerCandidate(params: {
  handle: string;
  profile?: Partial<TwitterProfileContentEntity> | null;
}): NonNullable<TwitterSpeakerContext["mentionedProfiles"]>[number] {
  const handle = normalizeTwitterHandle(
    params.profile?.author_handle ?? params.handle,
  );
  return {
    ...(params.profile?.author_name?.trim()
      ? { name: params.profile.author_name.trim() }
      : {}),
    handle: handle ? `@${handle}` : `@${params.handle}`,
  };
}

async function resolveTwitterAvatarFallbackSourceUrl(params: {
  deps: FunctionHandlerDeps;
  authorHandle: string;
  provider?: SaveContentProvider;
}): Promise<string | undefined> {
  try {
    const profile = await params.deps.twitterWorkflow.getTwitterProfileData({
      username: params.authorHandle,
      userId: params.deps.userId,
      provider: params.provider,
    });
    const avatar = profile.media.find(
      (entry): entry is AvatarMediaEntry => entry.type === "avatar",
    );
    if (avatar?.original_url?.trim()) {
      return avatar.original_url;
    }
  } catch (error) {
    params.deps.services.logger.error(
      "Failed to fetch Twitter profile avatar",
      { authorHandle: params.authorHandle, error },
    );
  }
  return undefined;
}

export async function enrichTweetAuthorAvatar(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  entityId: string;
  userId?: string | null;
  authorHandle: string | undefined;
  provider?: SaveContentProvider;
}): Promise<boolean> {
  const authorHandle = params.authorHandle?.trim();
  if (!authorHandle) {
    return false;
  }

  const assetPath = getTwitterAvatarAssetPath(authorHandle);
  if (
    await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
      deps: params.deps,
      assetPath,
    })
  ) {
    return false;
  }

  const fallbackSourceUrl = await resolveTwitterAvatarFallbackSourceUrl({
    deps: params.deps,
    authorHandle,
    provider: params.provider,
  });

  try {
    await params.deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
      {
        deps: params.deps,
        sourceUrls: [
          fallbackSourceUrl,
          params.deps.socialProfileAssetsWorkflow.buildUnavatarUrl({
            network: "twitter",
            handle: authorHandle,
          }),
        ],
        assetPath,
      },
    );
    return true;
  } catch (error) {
    params.deps.services.logger.error(
      "Failed to upload Twitter author avatar",
      { authorHandle, error },
    );
    params.contentEnrichment.reportAsyncEnrichmentIssue({
      backendSentry: params.deps.services.backendSentry,
      error,
      contentType: "twitter",
      stage: "upload-avatar",
      userId: params.userId ?? params.deps.userId,
      entityId: params.entityId,
      extras: { authorHandle },
    });
    return false;
  }
}

export async function ensureTwitterProfileSaved(params: {
  deps: FunctionHandlerDeps;
  metadata: Partial<TweetContentEntity>;
  provider?: SaveContentProvider;
}): Promise<boolean> {
  const authorHandle = normalizeTwitterHandle(params.metadata.author_handle);
  if (!authorHandle) {
    return false;
  }

  const saveResult =
    await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
      {
        data: {
          type: "twitterProfile",
          external_id: authorHandle,
        },
        skipUserLibrary: true,
        skipBilling: true,
        provider: params.provider,
      },
      params.deps,
    );

  return saveResult.isNew;
}

export async function ensureMentionedTwitterProfilesSaved(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  metadata: Partial<TweetContentEntity>;
  entityId: string;
  userId?: string | null;
  provider?: SaveContentProvider;
}): Promise<MentionedTwitterProfilesResult> {
  const handles = [
    ...new Set([
      normalizeTwitterHandle(params.metadata.author_handle),
      ...extractMentionedTwitterHandles(params.metadata),
    ]),
  ].filter((handle): handle is string => Boolean(handle));
  if (!handles.length) {
    return { profiles: [], updated: false };
  }

  const results = await Promise.all(
    handles.map(async (handle) => {
      try {
        const saveResult =
          await params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
            {
              data: {
                type: "twitterProfile",
                external_id: handle,
              },
              skipUserLibrary: true,
              skipBilling: true,
              waitForFetch: true,
              provider: params.provider,
            },
            params.deps,
          );
        const entity =
          saveResult.entity?.type === "twitterProfile"
            ? (saveResult.entity as Partial<TwitterProfileContentEntity>)
            : null;

        return {
          profile: mapTwitterProfileSpeakerCandidate({
            handle,
            profile: entity,
          }),
          updated: saveResult.isNew,
        };
      } catch (error) {
        params.deps.services.logger.error(
          "Failed to save mentioned Twitter profile",
          { handle, error },
        );
        params.contentEnrichment.reportAsyncEnrichmentIssue({
          backendSentry: params.deps.services.backendSentry,
          error,
          contentType: "twitter",
          stage: "save-mentioned-twitter-profile",
          userId: params.userId ?? params.deps.userId,
          entityId: params.entityId,
          extras: {
            handle,
          },
        });

        return {
          profile: mapTwitterProfileSpeakerCandidate({ handle }),
          updated: false,
        };
      }
    }),
  );

  return {
    profiles: results.map((result) => result.profile),
    updated: results.some((result) => result.updated),
  };
}
