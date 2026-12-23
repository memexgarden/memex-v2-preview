import type { ContentBodyKind } from "../types";

const CONTENT_BODY_EXTENSIONS: Record<ContentBodyKind, string> = {
  html: "html",
  "full-text": "txt",
  transcript: "json",
};

export const CONTENT_BODY_CONTENT_TYPES: Record<ContentBodyKind, string> = {
  html: "text/html; charset=utf-8",
  "full-text": "text/plain; charset=utf-8",
  transcript: "application/json",
};

export function buildContentBodyObjectPath(
  contentEntityId: string,
  kind: ContentBodyKind,
  sha256: string,
): string {
  return `${contentEntityId}/${kind}/${sha256}.${CONTENT_BODY_EXTENSIONS[kind]}`;
}
