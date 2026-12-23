import { cleanObject, mapObjectKeysToSnake } from "./value-normalization.ts";

export function normalizeContentMetadata(
  rawData: Record<string, unknown>,
): Record<string, unknown> {
  const mapped = mapObjectKeysToSnake(rawData) as Record<string, unknown>;

  delete mapped.id;
  delete mapped.type;
  delete mapped.created_at;
  delete mapped.updated_at;
  delete mapped.tag_ids;
  delete mapped.reference_content_ids;
  delete mapped.selectors;
  delete mapped.highlight_text;
  delete mapped.comment;

  if (mapped.full_url != null && mapped.url == null) {
    mapped.url = mapped.full_url;
  }
  if (mapped.full_html != null && mapped.html == null) {
    mapped.html = mapped.full_html;
  }

  return cleanObject(mapped) as Record<string, unknown>;
}

export function normalizeContentSourceMetadata(
  rawData: Record<string, unknown>,
): Record<string, unknown> {
  const mapped = mapObjectKeysToSnake(rawData) as Record<string, unknown>;
  delete mapped.id;
  delete mapped.created_at;
  delete mapped.updated_at;
  delete mapped.content_id;
  delete mapped.type;

  if (mapped.full_html != null && mapped.html == null) {
    mapped.html = mapped.full_html;
  }

  return cleanObject(mapped) as Record<string, unknown>;
}
