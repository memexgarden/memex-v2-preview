import {
  buildSharedReadPath,
  type SharedLinkUrlMode,
} from "@app/common/features/core/utils/content/shared-link-url";
import { ANONYMOUS_LANDING_DEMO_QUERY_PARAM } from "@app/common/features/demo-mode/types";

/** The reader path of a library entry, with the query parameters that stay. */
export function buildReaderEntryPath({
  locationSearch,
  hostQueryParams,
  ...entry
}: {
  contentId: string;
  mode: SharedLinkUrlMode;
  inviteToken: string | undefined;
  sharedResourceId: string | undefined;
  locationSearch: string;
  hostQueryParams: readonly string[];
}): string {
  const nextPath = new URL(buildSharedReadPath(entry), "https://memex.garden");
  const currentParams = new URLSearchParams(locationSearch);
  for (const key of [ANONYMOUS_LANDING_DEMO_QUERY_PARAM, ...hostQueryParams]) {
    const value = currentParams.get(key);
    if (value != null) {
      nextPath.searchParams.set(key, value);
    }
  }
  return `${nextPath.pathname}${nextPath.search}`;
}
