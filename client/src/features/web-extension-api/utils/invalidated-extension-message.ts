import type { WebExtensionServiceInterface } from "../types";

export const INVALIDATED_EXTENSION_MESSAGE =
  "Extension context invalidated. Please reload the page.";

/** An action can not succeed in a tab whose extension was updated or removed. */
export function getActionFailureMessage(
  webExtension: Pick<
    WebExtensionServiceInterface,
    "isRuntimeContextInvalidated"
  >,
  message: string,
): string {
  return webExtension.isRuntimeContextInvalidated()
    ? INVALIDATED_EXTENSION_MESSAGE
    : message;
}
