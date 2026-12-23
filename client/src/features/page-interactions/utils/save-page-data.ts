import { Effect } from "effect";
import { readAccountAccessToken } from "@/features/core/utils/require-current-account";
import type {
  ContentEntity,
  PageEntity,
  SubstackPostEntity,
} from "@app/common/features/page-interactions/types";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type { SavedContentEntityWithJob } from "../logic/types";
import type { OperationContext } from "./operation-context";
import {
  ensureContentEntityUuid,
  resolveClientContentEntityId,
} from "./resolve-client-content-entity-id";
import { normalizeSaveContentOutputForClient } from "./save-content-output";

/** Saves a page with the session of `userId`, the account that saves it. */
export function savePageData(
  ctx: OperationContext,
  content: ContentEntity & { url: string },
  options: { userId: string; skipFetchHydration?: boolean },
): Effect.Effect<SavedContentEntityWithJob, unknown> {
  const { auth, cloudFunctions } = ctx.deps.services;
  return Effect.gen(function* () {
    const pageData = yield* Effect.tryPromise({
      try: () => buildPageSaveData(ctx, content, options.userId),
      catch: (error) => error,
    });
    const accessToken = yield* readAccountAccessToken(auth, options.userId);
    const result = yield* Effect.tryPromise({
      try: () =>
        cloudFunctions.callFunction(
          "save-content-entity",
          {
            data: pageData as ContentEntity,
            ...(options.skipFetchHydration && {
              skipFetchHydration: true,
            }),
          },
          { accessToken },
        ),
      catch: (error) => error,
    });
    return yield* Effect.try({
      try: () => normalizeSaveContentOutputForClient(result),
      catch: (error) => error,
    });
  });
}

async function buildPageSaveData(
  ctx: OperationContext,
  content: ContentEntity & { url: string },
  userId: string,
) {
  const pageLikeContent = content as Partial<PageEntity | SubstackPostEntity>;
  const pageData = {
    title: pageLikeContent.title ?? "",
    url: content.url,
    type: content.type,
    id: content.id,
    external_id: content.external_id,
    normalized_url: normalizeUrl(content.url),
    ...(pageLikeContent.canonical_url && {
      canonical_url: pageLikeContent.canonical_url,
    }),
    description: pageLikeContent.description ?? "",
    image_url: pageLikeContent.image_url,
    keywords: pageLikeContent.keywords ?? "",
    author: pageLikeContent.author ?? "",
    ...(pageLikeContent.published_at != null && {
      published_at: pageLikeContent.published_at,
    }),
    ...(pageLikeContent.html != null && {
      html: pageLikeContent.html,
    }),
    ...(pageLikeContent.public_web_scope != null && {
      public_web_scope: pageLikeContent.public_web_scope,
    }),
    ...(pageLikeContent.public_web_detection_evidence != null && {
      public_web_detection_evidence:
        pageLikeContent.public_web_detection_evidence,
    }),
  };
  pageData.id =
    pageData.external_id != null
      ? await resolveClientContentEntityId(ctx.deps, {
          contentType: pageData.type,
          externalId: pageData.external_id,
          requestedId: pageData.id,
          publicWebScope: pageData.public_web_scope,
          userId,
        })
      : ensureContentEntityUuid(pageData.id);
  return pageData;
}
