import { getContentIdForUrl } from "./save-content-entity-shared";

export function getPdfSourceUrlExternalId(sourceUrl: string): string {
  return `source-url:${getContentIdForUrl(sourceUrl)}`;
}
