import { normalizeUrl } from "@app/common/features/core/utils/url-utils/normalize";
import type {
  SaveContentFunctionInput,
  SaveContentItemInput,
} from "@app/common/features/page-interactions/handlers/types";

/**
 * A queued save without the saves of one page, or null when nothing is left.
 * The user gave up on the page, not on notes and highlights they made on it, so
 * its annotations stay.
 */
export function withoutPageSaves(
  payload: SaveContentFunctionInput,
  normalizedUrl: string,
): SaveContentFunctionInput | null {
  // A retry names a request on the server and holds no page.
  if ("action" in payload) return payload;
  if (!("items" in payload)) {
    return isPageSave(payload, normalizedUrl) ? null : payload;
  }
  const items = payload.items.filter(
    (item) => !isPageSave(item, normalizedUrl),
  );
  if (items.length === payload.items.length) return payload;
  return items.length === 0 ? null : { ...payload, items };
}

function isPageSave(
  { data }: SaveContentItemInput,
  normalizedUrl: string,
): boolean {
  if ("type" in data && data.type === "annotation") return false;
  return data.url != null && normalizeUrl(data.url) === normalizedUrl;
}
