import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt } from "../../core/utils/attempt";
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

function resolveTwitterAvatarFallbackSourceUrl(params: {
  deps: FunctionHandlerDeps;
  authorHandle: string;
  provider?: SaveContentProvider;
}): Effect.Effect<string | undefined> {
  return attempt(() =>
    params.deps.twitterWorkflow.getTwitterProfileData({
      username: params.authorHandle,
      userId: params.deps.userId,
      provider: params.provider,
    }),
  ).pipe(
    Effect.map((profile) => {
      const avatar = profile.media.find(
        (entry): entry is AvatarMediaEntry => entry.type === "avatar",
      );
      return avatar?.original_url?.trim() ? avatar.original_url : undefined;
    }),
    Effect.catch((error) =>
      Effect.sync(() => {
        params.deps.services.logger.error(
          "Failed to fetch Twitter profile avatar",
          { authorHandle: params.authorHandle, error },
        );
        return undefined;
      }),
    ),
  );
}

/** Whether the author got a new avatar. */
export function enrichTweetAuthorAvatar(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  entityId: string;
  userId?: string | null;
  authorHandle: string | undefined;
  provider?: SaveContentProvider;
}): Effect.Effect<boolean, unknown> {
  return Effect.gen(function* () {
    const { deps } = params;
    const authorHandle = params.authorHandle?.trim();
    if (!authorHandle) {
      return false;
    }

    const assetPath = getTwitterAvatarAssetPath(authorHandle);
    if (
      yield* attempt(() =>
        deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath({
          deps,
          assetPath,
        }),
      )
    ) {
      return false;
    }

    const fallbackSourceUrl = yield* resolveTwitterAvatarFallbackSourceUrl({
      deps,
      authorHandle,
      provider: params.provider,
    });

    return yield* attempt(() =>
      deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
        {
          deps,
          sourceUrls: [
            fallbackSourceUrl,
            deps.socialProfileAssetsWorkflow.buildUnavatarUrl({
              network: "twitter",
              handle: authorHandle,
            }),
          ],
          assetPath,
        },
      ),
    ).pipe(
      Effect.as(true),
      Effect.catch((error) =>
        Effect.sync(() => {
          deps.services.logger.error("Failed to upload Twitter author avatar", {
            authorHandle,
            error,
          });
          params.contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "twitter",
            stage: "upload-avatar",
            userId: params.userId ?? deps.userId,
            entityId: params.entityId,
            extras: { authorHandle },
          });
          return false;
        }),
      ),
    );
  });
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
