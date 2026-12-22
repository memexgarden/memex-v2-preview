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

export async function savePageData(
  ctx: OperationContext,
  content: ContentEntity & { url: string },
  options: { skipFetchHydration?: boolean } = {},
): Promise<SavedContentEntityWithJob> {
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
        })
      : ensureContentEntityUuid(pageData.id);

  const result = await ctx.deps.services.cloudFunctions.callFunction(
    "save-content-entity",
    {
      data: pageData as ContentEntity,
      ...(options.skipFetchHydration && {
        skipFetchHydration: true,
      }),
    },
  );
  return normalizeSaveContentOutputForClient(result);
}
