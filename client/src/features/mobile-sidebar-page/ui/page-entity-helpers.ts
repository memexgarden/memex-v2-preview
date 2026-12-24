import { Effect } from "effect";
import {
  getTweetIdFromUrl,
  getTwitterHandleFromUrl,
} from "@app/common/features/social-media/utils/twitter-url";
import { cacheRead } from "@/features/core/utils/cache-read";
import { normalizeCurrentPageTitle } from "@/features/core/utils/current-page-title";
import { isMemexUrl } from "@/features/core/utils/memex-url-utils";
import {
  isDeterministicUserOwnedContentType,
  isSharedContentType,
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/core/utils/content/content-id-policy";
import type {
  ContentEntity,
  WebContentType,
} from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/features/core/utils/generate-uuid";
import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import { getPageIdentity } from "../utils/page-bridge/page-scope";
import { isPlainObject } from "../utils/native-message";
import {
  PAGE_SAVE_FORBIDDEN_FIELDS,
  X_NON_CONTENT_HANDLES,
} from "./logic-constants";
import { MAX_PAGE_HTML_LENGTH } from "../utils/page-bridge/scoped-modules";

/** A page the library can hold: http(s), not Memex, not an X feed page. */
export function isLibraryPageUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    isMemexUrl(url)
  ) {
    return false;
  }
  const contentType = getPageIdentity(url)?.type;
  if (contentType === "twitter" || contentType === "twitterProfile") {
    const handle = getTwitterHandleFromUrl(url);
    return (
      getTweetIdFromUrl(url) != null ||
      (handle != null && !X_NON_CONTENT_HANDLES.has(handle))
    );
  }
  return true;
}

type UnsavedPageEntity = ContentEntity & { unsaved: true };

export function buildUnsavedPageEntity(params: {
  url: string;
  contentType: WebContentType;
  title: string;
  externalId: string;
  userId: string;
}): Effect.Effect<UnsavedPageEntity, unknown> {
  const { contentType, externalId, userId } = params;
  return cacheRead(async () => {
    if (isSharedContentType(contentType)) {
      return mapSharedContentIdDeterministic({ type: contentType, externalId });
    }
    return isDeterministicUserOwnedContentType(contentType)
      ? mapUserOwnedContentIdDeterministic({
          userId,
          type: contentType,
          externalId,
        })
      : generateUUID();
  }).pipe(
    Effect.flatMap((id) =>
      Effect.try({
        try: () => withPageFields(id, params),
        catch: (error) => error,
      }),
    ),
  );
}

function withPageFields(
  id: string,
  params: Parameters<typeof buildUnsavedPageEntity>[0],
): UnsavedPageEntity {
  const now = Date.now();
  return {
    id,
    type: params.contentType,
    external_id: params.externalId,
    url: params.url,
    normalized_url: normalizeUrl(params.url),
    title:
      normalizeCurrentPageTitle(params.title) || new URL(params.url).hostname,
    user_id: params.userId,
    tag_ids: [],
    created_at: now,
    updated_at: now,
    unsaved: true,
  } as unknown as UnsavedPageEntity;
}

export function buildSavePageEntity(params: {
  current: ContentEntity;
  pageUrl: string;
  request: unknown;
}): ContentEntity {
  const { current, pageUrl, request } = params;
  const data =
    isPlainObject(request) && isPlainObject(request.data) ? request.data : {};
  const pageFields = { ...data };
  for (const field of PAGE_SAVE_FORBIDDEN_FIELDS) {
    delete pageFields[field];
  }
  const html =
    typeof data.html === "string" &&
    data.html.trim().length > 0 &&
    data.html.length <= MAX_PAGE_HTML_LENGTH
      ? data.html
      : undefined;
  return {
    ...current,
    ...pageFields,
    id: current.id,
    type:
      current.type === "web" && data.type === "substack"
        ? "substack"
        : current.type,
    url: pageUrl,
    normalized_url: normalizeUrl(pageUrl),
    external_id: current.external_id,
    ...(html ? { html } : {}),
    unsaved: true,
  } as ContentEntity;
}
