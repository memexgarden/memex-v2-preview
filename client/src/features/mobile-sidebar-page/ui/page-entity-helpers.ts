import type { MobileSidebarPageContext } from "@/features/mobile-browser/page-bridge/protocol";
import {
  getTweetIdFromUrl,
  getTwitterHandleFromUrl,
} from "@/features/twitter/utils.ts/extract-twitter-metadata";
import { normalizeCurrentPageTitle } from "@/utils/current-page-title";
import { isMemexUrl } from "@/utils/memex-url-utils";
import {
  isDeterministicUserOwnedContentType,
  isSharedContentType,
  mapSharedContentIdDeterministic,
  mapUserOwnedContentIdDeterministic,
} from "@app/common/features/page-interactions/id-policy";
import type {
  ContentEntity,
  WebContentType,
} from "@app/common/features/page-interactions/types";
import { generateUUID } from "@app/common/utils/generate-uuid";
import { normalizeUrl } from "@app/common/utils/url-utils/normalize";
import { getPageIdentity } from "../page-bridge/page-scope";
import {
  PAGE_SAVE_FORBIDDEN_FIELDS,
  X_NON_CONTENT_HANDLES,
} from "./logic-constants";
import { MAX_PAGE_HTML_LENGTH } from "../page-bridge/scoped-modules";

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

export function readPageContext(
  value: unknown,
): MobileSidebarPageContext | null {
  if (
    !isPlainObject(value) ||
    typeof value.documentKey !== "string" ||
    (value.url !== null && typeof value.url !== "string") ||
    (value.title !== null && typeof value.title !== "string")
  ) {
    return null;
  }
  return value as unknown as MobileSidebarPageContext;
}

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

export async function buildUnsavedPageEntity(params: {
  url: string;
  contentType: WebContentType;
  title: string;
  externalId: string;
  userId: string;
}): Promise<ContentEntity & { unsaved: true }> {
  const { contentType } = params;
  const id = isSharedContentType(contentType)
    ? await mapSharedContentIdDeterministic({
        type: contentType,
        externalId: params.externalId,
      })
    : isDeterministicUserOwnedContentType(contentType)
      ? await mapUserOwnedContentIdDeterministic({
          userId: params.userId,
          type: contentType,
          externalId: params.externalId,
        })
      : generateUUID();
  const now = Date.now();
  return {
    id,
    type: contentType,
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
  } as unknown as ContentEntity & { unsaved: true };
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
