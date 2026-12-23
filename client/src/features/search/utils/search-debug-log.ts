export const SHOULD_LOG_SEARCH_DEBUG = import.meta.env?.MODE === "development";

export function logSearchDebug(label: string, payload: unknown): void {
  if (!SHOULD_LOG_SEARCH_DEBUG) {
    return;
  }

  // oxlint-disable-next-line no-console
  console.log(`[Memex search debug] ${label}`, payload);
}
