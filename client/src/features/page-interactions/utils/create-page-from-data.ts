import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import {
  detectContentType,
  getContentIdForUrl,
} from "@app/common/features/core/utils/content/content-entity-utils";
import { classifyPublicWebContent } from "@app/common/features/core/utils/content/public-web-detection";
import type {
  ContentEntity,
  ContentType,
  FailedUrlInboxEntry,
  PageEntity,
  SubredditContentEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { isUnsupportedFacebookStoryUrl } from "@app/common/features/social-media/utils/facebook-url";
import { getTikTokVideoIdFromUrl } from "@app/common/features/social-media/utils/tiktok-url";
import {
  isAccountChangedError,
  readAccountAccessToken,
} from "@/features/core/utils/require-current-account";
import { normalizeContentEntityForClient } from "./normalize-content-entity";
import type { OperationContext } from "./operation-context";
import { maybePersistClosedTabSaveFailure } from "./persist-closed-tab-save-failure";
import { requireCurrentUserId } from "./require-current-user-id";
import { resolveClientContentEntityId } from "./resolve-client-content-entity-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";
import { publishSaveEvents } from "./save-outbox";
import { savePageData } from "./save-page-data";

type PageInput = {
  data: Partial<ContentEntity> & { url: string };
  html?: string;
  failureFallbackSource?: FailedUrlInboxEntry["source"];
  skipFetchHydration?: boolean;
  /** The account that started the save. */
  expectedUserId?: string;
};

/** Types that are saved without page HTML. The answer has all entities. */
const TYPES_WITH_RELATED_ENTITIES: ReadonlySet<ContentType> = new Set([
  "twitter",
  "instagram",
  "instagramProfile",
  "linkedin",
  "linkedinProfile",
  "linkedinCompany",
  "rumble",
  "rumbleChannel",
]);

/** Types that are saved without page HTML and give one entity back. */
const SINGLE_ENTITY_TYPES: ReadonlySet<ContentType> = new Set([
  "twitterProfile",
  "youtubeChannel",
  "subreddit",
  "tiktok",
  "reddit",
  "facebook",
]);

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });
const trySync = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (error) => error });

/**
 * Saves a page for the account that started the save, or else for the account
 * that is signed in now. Each step keeps that account: after an account change
 * the save fails and no event is sent.
 */
export function createPageFromData(
  ctx: OperationContext,
  input: PageInput,
): Promise<ContentEntity> {
  const signal = ctx.getRunSignal();
  const { url } = input.data;
  return runBoundaryEffect(
    Effect.gen(function* () {
      if (typeof url !== "string" || !url.trim()) {
        return yield* Effect.fail(new Error("A page URL is required"));
      }
      let userId: string | undefined;
      return yield* Effect.gen(function* () {
        userId = yield* tryAsync(() =>
          requireCurrentUserId(ctx.deps, input.expectedUserId),
        );
        const { entity, isSaved } = yield* savePage(ctx, input, userId);
        if (!isSaved) return entity;
        yield* publishSaveEvents({
          ctx,
          signal,
          userId,
          expectedUserId: userId,
          events: [{ type: "entityCreated", entity }],
        });
        return entity;
      }).pipe(
        Effect.tapError((error) =>
          // The failed page belongs to an account that is not signed in.
          isAccountChangedError(error)
            ? Effect.void
            : maybePersistClosedTabSaveFailure(ctx, {
                url,
                error,
                failureFallbackSource: input.failureFallbackSource,
                expectedUserId: userId,
              }),
        ),
      );
    }),
  );
}

function savePage(
  ctx: OperationContext,
  input: PageInput,
  userId: string,
): Effect.Effect<{ entity: ContentEntity; isSaved: boolean }, unknown> {
  return Effect.gen(function* () {
    const { url } = input.data;
    const { contentType, contentId } = yield* trySync(() => {
      if (isUnsupportedFacebookStoryUrl(url)) {
        throw new Error("Facebook Stories are not supported at this point");
      }
      const contentType = detectContentType(url);
      if (contentType === "tiktok" && !getTikTokVideoIdFromUrl(url)) {
        throw new Error("Only TikTok video URLs are supported");
      }
      return { contentType, contentId: getContentIdForUrl(url) };
    });
    const hasRelatedEntities = TYPES_WITH_RELATED_ENTITIES.has(contentType);
    if (!hasRelatedEntities && !SINGLE_ENTITY_TYPES.has(contentType)) {
      const entity = yield* saveWebPage(ctx, input, {
        contentType,
        contentId,
        userId,
      });
      return { entity, isSaved: true };
    }

    const existingEntity = yield* tryAsync(() =>
      ctx.deps.storage.pageInteractions.findPageEntityByExternalId(contentId, {
        user_id: userId,
      }),
    );
    if (existingEntity) return { entity: existingEntity, isSaved: false };

    const id = yield* resolveClientContentEntityId(ctx.deps, {
      contentType,
      externalId: contentId,
      requestedId: input.data.id,
      userId,
    });
    const data = buildEntityData(input.data, { id, contentType, contentId });
    const { auth, cloudFunctions } = ctx.deps.services;
    const accessToken = yield* readAccountAccessToken(auth, userId);
    const result = yield* tryAsync(() =>
      cloudFunctions.callFunction(
        "save-content-entity",
        { data },
        { accessToken },
      ),
    );
    const entity = yield* trySync(() =>
      hasRelatedEntities
        ? normalizeSaveContentOutputForClient(result)
        : normalizeContentEntityForClient(result.entity),
    );
    return { entity, isSaved: true };
  });
}

type PageIdentity = {
  contentType: ContentType;
  contentId: string;
  userId: string;
};

function buildEntityData(
  data: PageInput["data"],
  { id, contentType, contentId }: Omit<PageIdentity, "userId"> & { id: string },
): ContentEntity {
  return {
    // The server reads the details of these two types itself.
    ...(contentType === "tiktok" || contentType === "facebook" ? {} : data),
    ...(contentType === "tiktok" ? {} : { url: data.url }),
    id,
    external_id: contentId,
    user_id: data.user_id || "",
    type: contentType,
    ...(contentType === "subreddit" && {
      subreddit_name:
        (data as Partial<SubredditContentEntity>).subreddit_name ??
        contentId.replace(/^subreddit:/, ""),
    }),
    tag_ids: data.tag_ids || [],
    created_at: Date.now(),
    updated_at: Date.now(),
  } as ContentEntity;
}

function saveWebPage(
  ctx: OperationContext,
  { data, html, skipFetchHydration }: PageInput,
  { contentType, contentId, userId }: PageIdentity,
) {
  const url = data.url;
  return Effect.gen(function* () {
    const pageLikeContentType =
      data.type === "substack" || contentType === "substack"
        ? "substack"
        : "web";
    const pageData = yield* trySync(() => {
      const publicWebDetection =
        contentType === "web" &&
        data.type !== "substack" &&
        !(data as Partial<PageEntity>).public_web_scope &&
        html?.trim()
          ? classifyPublicWebContent({ pageUrl: url, html })
          : null;
      return {
        ...data,
        user_id: data.user_id || "",
        type:
          contentType === "youtube" ||
          contentType === "youtubeShorts" ||
          contentType === "claude"
            ? contentType
            : pageLikeContentType,
        external_id: contentId,
        ...(publicWebDetection
          ? {
              public_web_scope: publicWebDetection.scope,
              public_web_detection_evidence: publicWebDetection.evidence,
            }
          : {}),
      } as unknown as PageEntity | SubstackPostEntity;
    });
    pageData.id = yield* resolveClientContentEntityId(ctx.deps, {
      contentType: pageData.type,
      externalId: contentId,
      requestedId: pageData.id,
      publicWebScope: pageData.public_web_scope,
      userId,
    });

    return yield* savePageData(
      ctx,
      { ...pageData, ...(html != null && { html }) },
      {
        userId,
        skipFetchHydration:
          skipFetchHydration === true || (html?.trim().length ?? 0) > 0,
      },
    );
  });
}
