import { MOBILE_PAGE_CONTENT_MAX_LENGTH } from "@/features/mobile-browser/types";
import type { RegisteredModule } from "@/features/web-extension-rpc/utils/web-extension-rpc";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import {
  getPageIdentity,
  getSiteButtonSite,
  isSameSiteUrl,
} from "./page-scope";
import { ENTITY_ALIAS_FIELDS } from "./state-sync";

export const MAX_LIST_LENGTH = 200;

/**
 * Fields of a page-data save (a Reddit post's data) that carry another
 * item's identity. The entity's identity comes from its URL only.
 */
export const PAGE_DATA_IDENTITY_FIELDS = [
  "id",
  "type",
  "url",
  "user_id",
  "tag_ids",
  "unsaved",
  "external_id",
  "normalized_url",
  "canonical_url",
  "migration_source",
  "public_token",
  "source_identity",
  "isbn_10",
  "isbn_13",
  "asin",
  "kindle_book_id",
  "kindle",
  "google_books",
  "open_library",
  "superseded_by_content_id",
  ...ENTITY_ALIAS_FIELDS,
] as const;

/** The selector fields that are not its own metadata, for onboarding. */
export const SELECTOR_NON_METADATA_FIELDS = [
  "id",
  "type",
  "target_id",
  "user_id",
  "created_at",
  "updated_at",
  "external_id",
  "tag_ids",
  "reference_content_ids",
  "unsaved",
  ...ENTITY_ALIAS_FIELDS,
] as const;

class PageHelperCallRejected extends Error {
  constructor(message: string) {
    super(`Not allowed for this page: ${message}`);
    this.name = "PageHelperCallRejected";
  }
}

export function reject(message: string): never {
  throw new PageHelperCallRejected(message);
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  if (value == null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

export function requireObject(
  value: unknown,
  name: string,
): Record<string, unknown> {
  if (!isPlainObject(value)) {
    reject(`${name} must be an object`);
  }
  return value;
}

export function requireString(value: unknown, name: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 2048) {
    reject(`${name} must be a string`);
  }
  return value;
}

export function requireStringList(value: unknown, name: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length > MAX_LIST_LENGTH ||
    !value.every((item) => typeof item === "string" && item.length <= 2048)
  ) {
    reject(`${name} must be a list of strings`);
  }
  return value as string[];
}

export function requireSelectorChanges(
  value: unknown,
  existing: ContentEntity,
): string[] {
  const fields = requireStringList(value, "changedFields");
  const drawing =
    existing.type === "selector" && existing.selector_type === "drawing";
  if (
    !fields.length ||
    fields.some(
      (field) =>
        field !== "color" &&
        !(drawing && (field === "drawing" || field === "position")),
    )
  ) {
    reject("these highlight fields");
  }
  return fields;
}

export function withoutFields(
  value: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const result = { ...value };
  for (const field of fields) {
    delete result[field];
  }
  return result;
}

export function hasAliasFields(value: Record<string, unknown>): boolean {
  return ENTITY_ALIAS_FIELDS.some((field) => field in value);
}

/** Page HTML within the size limit; longer HTML is dropped, not cut. */
export function boundedHtml(value: unknown): string | undefined {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= MOBILE_PAGE_CONTENT_MAX_LENGTH
    ? value
    : undefined;
}

function optionalText(value: unknown, maxLength: number): string | undefined {
  return typeof value === "string" ? value.slice(0, maxLength) : undefined;
}

/**
 * Entity data for a save of a URL of the page's own site. The type comes
 * from the URL, so the save is the URL's item and nothing else (no book by
 * ISBN, no entity by id). `url-save` keeps only what a URL save takes;
 * `page-data` keeps the page's description of the item (a Reddit post) and
 * drops every identity field.
 */
export function sanitizeSaveData(
  data: unknown,
  pageUrl: string,
  mode: "url-save" | "page-data",
): Record<string, unknown> & { url: string; type: string } {
  const record = requireObject(data, "data");
  if (!isSameSiteUrl(record.url, pageUrl)) {
    reject("the URL is not of this site");
  }
  const url = record.url;
  const identity = getPageIdentity(url);
  if (!identity) {
    reject("this URL");
  }
  const type = identity.type;
  if (record.type != null && record.type !== type) {
    reject("an item of another type than its URL");
  }
  const html = boundedHtml(record.html);
  if (mode === "page-data") {
    const sanitized = withoutFields(record, [
      ...PAGE_DATA_IDENTITY_FIELDS,
      "html",
    ]);
    return { ...sanitized, url, type, ...(html ? { html } : {}) };
  }
  const title = optionalText(record.title, 2048);
  const description = optionalText(record.description, 10_000);
  return {
    url,
    type,
    ...(title != null ? { title } : {}),
    ...(description != null ? { description } : {}),
    ...(isSameSiteUrl(record.image_url, pageUrl)
      ? { image_url: record.image_url }
      : {}),
    ...(isSameSiteUrl(record.quoted_post_url, pageUrl)
      ? { quoted_post_url: record.quoted_post_url }
      : {}),
    ...(html ? { html } : {}),
  };
}

/** Returns the entity's ID, type, URL, external ID, saved state, and any title or job ID. */
export function limitSavedEntity(
  entity: ContentEntity | null | undefined,
  url?: string,
): Partial<ContentEntity> | null {
  if (!entity) {
    return null;
  }
  const saved = entity as ContentEntity & {
    jobId?: string;
    title?: string | null;
    url?: string;
    external_id?: string;
  };
  return {
    id: saved.id,
    type: saved.type,
    url: url ?? saved.url,
    external_id: saved.external_id,
    ...(saved.title != null ? { title: saved.title } : {}),
    ...(saved.jobId ? { jobId: saved.jobId } : {}),
    unsaved: false,
  } as Partial<ContentEntity>;
}

export function limitSaveContentResult(result: unknown, url: string): unknown {
  if (isPlainObject(result) && typeof result.processingRequestId === "string") {
    return { ok: true, processingRequestId: result.processingRequestId };
  }
  return limitSavedEntity(result as ContentEntity, url);
}

export function isSameImageLink(
  selector: Record<string, unknown>,
  existing: object,
): boolean {
  return (
    (selector.image_id ?? null) ===
    ((existing as { image_id?: unknown }).image_id ?? null)
  );
}

/** No prototype, so `constructor` and the like are no callable methods. */
export function toModule(
  methods: Record<string, (...args: never[]) => unknown>,
) {
  return Object.assign(Object.create(null), methods) as RegisteredModule;
}

/**
 * Ids the site buttons look up without a URL: Reddit posts on Reddit and
 * posts on X. Any other id needs a URL of the page's site.
 */
export function isOwnSiteExternalId(
  externalId: string,
  pageUrl: string,
): boolean {
  const site = getSiteButtonSite(pageUrl);
  if (site === "reddit") {
    return /^(reddit:[^:/\s]+:[^:/\s]+|subreddit:[^:/\s]+)$/.test(externalId);
  }
  if (site === "x") {
    return /^\d{1,25}$/.test(externalId);
  }
  return false;
}
