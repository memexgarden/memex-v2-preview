import { Effect } from "effect";
import type { FunctionHandlerDeps } from "../../core/handlers/types";
import { attempt, attemptWrite } from "../../core/utils/attempt";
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

/** Whether the author got a new avatar. A tweet without it is complete. */
export function enrichTweetAuthorAvatar(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  entityId: string;
  userId?: string | null;
  authorHandle: string | undefined;
  provider?: SaveContentProvider;
}): Effect.Effect<boolean> {
  const { deps } = params;
  const profileAssets = deps.socialProfileAssetsWorkflow;
  const authorHandle = params.authorHandle?.trim();
  if (!authorHandle) return Effect.succeed(false);

  const assetPath = getTwitterAvatarAssetPath(authorHandle);
  return Effect.gen(function* () {
    const isStored = yield* attempt(async () =>
      profileAssets.hasStoredImageAssetPath({ deps, assetPath }),
    );
    if (isStored) return false;

    const fallbackSourceUrl = yield* resolveTwitterAvatarFallbackSourceUrl({
      deps,
      authorHandle,
      provider: params.provider,
    });
    yield* attemptWrite(async () =>
      profileAssets.uploadRemoteProfileImageAssetFromSources({
        deps,
        sourceUrls: [
          fallbackSourceUrl,
          profileAssets.buildUnavatarUrl({
            network: "twitter",
            handle: authorHandle,
          }),
        ],
        assetPath,
      }),
    );
    return true;
  }).pipe(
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
}

/** Whether the author got a new profile. */
export function ensureTwitterProfileSaved(params: {
  deps: FunctionHandlerDeps;
  metadata: Partial<TweetContentEntity>;
  provider?: SaveContentProvider;
}): Effect.Effect<boolean, unknown> {
  const authorHandle = normalizeTwitterHandle(params.metadata.author_handle);
  if (!authorHandle) return Effect.succeed(false);

  return attemptWrite(async () =>
    params.deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
      {
        data: { type: "twitterProfile", external_id: authorHandle },
        skipUserLibrary: true,
        skipBilling: true,
        provider: params.provider,
      },
      params.deps,
    ),
  ).pipe(Effect.map(({ isNew }) => isNew));
}

/** A profile that is not saved still gives its handle. */
export function ensureMentionedTwitterProfilesSaved(params: {
  deps: FunctionHandlerDeps;
  contentEnrichment: TwitterContentEnrichmentCollaborators;
  metadata: Partial<TweetContentEntity>;
  entityId: string;
  userId?: string | null;
  provider?: SaveContentProvider;
}): Effect.Effect<MentionedTwitterProfilesResult> {
  const { deps } = params;
  const handles = [
    ...new Set([
      normalizeTwitterHandle(params.metadata.author_handle),
      ...extractMentionedTwitterHandles(params.metadata),
    ]),
  ].filter((handle): handle is string => Boolean(handle));

  const save = (handle: string) =>
    attemptWrite(async () =>
      deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
        {
          data: { type: "twitterProfile", external_id: handle },
          skipUserLibrary: true,
          skipBilling: true,
          waitForFetch: true,
          provider: params.provider,
        },
        deps,
      ),
    ).pipe(
      Effect.map(({ entity, isNew }) => ({
        profile: mapTwitterProfileSpeakerCandidate({
          handle,
          profile:
            entity?.type === "twitterProfile"
              ? (entity as Partial<TwitterProfileContentEntity>)
              : null,
        }),
        updated: isNew,
      })),
      Effect.catch((error) =>
        Effect.sync(() => {
          deps.services.logger.error(
            "Failed to save mentioned Twitter profile",
            { handle, error },
          );
          params.contentEnrichment.reportAsyncEnrichmentIssue({
            backendSentry: deps.services.backendSentry,
            error,
            contentType: "twitter",
            stage: "save-mentioned-twitter-profile",
            userId: params.userId ?? deps.userId,
            entityId: params.entityId,
            extras: { handle },
          });
          return {
            profile: mapTwitterProfileSpeakerCandidate({ handle }),
            updated: false,
          };
        }),
      ),
    );

  return Effect.map(
    Effect.forEach(handles, save, { concurrency: "unbounded" }),
    (results) => ({
      profiles: results.map(({ profile }) => profile),
      updated: results.some(({ updated }) => updated),
    }),
  );
}
