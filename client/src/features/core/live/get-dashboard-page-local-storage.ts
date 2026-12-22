import {
  DEMO_MODE_QUERY_PARAM,
  normalizeDemoSlug,
} from "@app/common/features/demo-mode/types";
import { PageLocalStorage } from "@/features/dashboard/storage/page-local-storage";
import type { PageLocalStorageInterface } from "@/features/dashboard/storage/types";
import { HERO_PREVIEW_SLUG } from "@/features/demo-mode/types";

/**
 * Null outside a web page: an extension page keeps these values in
 * chrome.storage, which has no synchronous read.
 */
export function getDashboardPageLocalStorage(): PageLocalStorageInterface | null {
  if (
    typeof window === "undefined" ||
    normalizeDemoSlug(
      new URLSearchParams(window.location.search).get(DEMO_MODE_QUERY_PARAM),
    ) === HERO_PREVIEW_SLUG ||
    (window.location.protocol !== "http:" &&
      window.location.protocol !== "https:")
  ) {
    return null;
  }
  try {
    return new PageLocalStorage({ localStorage: window.localStorage });
  } catch {
    return null;
  }
}
