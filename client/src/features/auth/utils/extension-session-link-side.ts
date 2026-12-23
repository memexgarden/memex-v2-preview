import { getApiUrl } from "@/features/core/utils/api-url";
import type { Deps } from "../logic/types";

export type ExtensionSessionLinkSideDeps = Pick<
  Deps,
  "disableExtensionAuthSync" | "isWebApp" | "isObsidian" | "extensionBrowser"
>;

/** The part of this client in the browser's sign-in link; null for no part. */
export function getExtensionSessionLinkSide({
  disableExtensionAuthSync,
  isWebApp,
  isObsidian,
  extensionBrowser,
}: ExtensionSessionLinkSideDeps): "web" | "extension" | null {
  if (disableExtensionAuthSync) {
    return null;
  }
  if (isWebApp) {
    // The link cookie is first-party: the web app uses it only where
    // it shares the instance origin (hosted and self-hosted, not a
    // local dev server on another port).
    return typeof window !== "undefined" &&
      new URL(getApiUrl()).origin === window.location.origin
      ? "web"
      : null;
  }
  if (isObsidian) {
    return null;
  }
  return extensionBrowser.hasCompletedNavigationEvent() ? "extension" : null;
}
