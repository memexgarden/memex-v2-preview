import type { ProviderLaunchContext } from "../types";

/**
 * Web search by the provider's own tools, on unless the request turns it off
 * with `metadata.webSearch: false` (the chat's "Include web results").
 */
export function isProviderWebSearchEnabled(context: ProviderLaunchContext) {
  return context.execution.request.metadata?.webSearch !== false;
}
