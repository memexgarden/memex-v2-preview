import {
  readDatabase,
  readStorage,
  type StorageReadOptions,
} from "@app/common/features/core/storage/storage-read";
import type {
  PdfContentEntity,
  PdfDocumentPage,
  PdfDocumentSource,
} from "@app/common/features/page-interactions/types";
import type { CommonDataClient } from "@app/common/features/core/database/database-client-types";
import {
  mapPdfContentIdDeterministic,
  normalizePdfFingerprint,
} from "@app/common/features/core/utils/content/content-id-policy";
import { toCommonJson } from "@app/common/features/core/utils/content/content-entity-row-normalization";
import { getUserId } from "../utils/get-user-id";
import { getContentEntitiesByIds } from "./content-entity-query-storage";

const hasMetadataValue = (value: unknown): boolean => {
  if (value == null) {
    return false;
  }

  if (typeof value === "string") {
    return value.trim().length > 0;
  }

  if (Array.isArray(value)) {
    return value.length > 0;
  }

  return true;
};

const keepExistingMetadataValue = <T>(
  existingValue: unknown,
  nextValue: T,
): T => (hasMetadataValue(existingValue) ? (existingValue as T) : nextValue);

const normalizeAuthorList = (authors?: string[]): string[] => {
  if (!Array.isArray(authors)) {
    return [];
  }

  return authors
    .map((author) => author.trim())
    .filter((author) => author.length > 0);
};

export async function savePdfDocumentData(
  db: CommonDataClient,
  params: {
    contentEntityId: string;
    canonicalFingerprint: string;
    title: string;
    authors?: string[];
    keywords?: string;
    publishedAt?: number;
    pageCount?: number;
    metadata?: Record<string, unknown>;
    sources?: PdfDocumentSource[];
    pages: PdfDocumentPage[];
  },
): Promise<void> {
  const normalizedCanonicalFingerprint = normalizePdfFingerprint(
    params.canonicalFingerprint,
  );
  const deterministicPdfContentId = await mapPdfContentIdDeterministic({
    fingerprint: normalizedCanonicalFingerprint,
  });

  if (params.contentEntityId !== deterministicPdfContentId) {
    throw new Error(
      `PDF content ID "${params.contentEntityId}" does not match deterministic fingerprint ID "${deterministicPdfContentId}"`,
    );
  }

  const normalizedPages = params.pages
    .map((page) => ({
      page_number: page.pageNumber,
      text: page.text,
    }))
    .filter(
      (page) => Number.isInteger(page.page_number) && page.page_number > 0,
    );
  const { data: existingEntityRow, error: existingEntityError } = await db
    .from("content_entities")
    .select("metadata")
    .eq("id", params.contentEntityId)
    .maybeSingle();

  if (existingEntityError) {
    throw existingEntityError;
  }

  const existingMetadata =
    (existingEntityRow?.metadata as Record<string, unknown> | null) ?? {};
  const {
    author: _existingMetadataAuthor,
    info: _existingMetadataInfo,
    ...existingMetadataWithoutLegacyFields
  } = existingMetadata;
  const {
    author: _paramsMetadataAuthor,
    info: _paramsMetadataInfo,
    ...paramsMetadataWithoutLegacyFields
  } = params.metadata ?? {};
  const existingSourceUrls = Array.isArray(existingMetadata.source_urls)
    ? existingMetadata.source_urls.filter(
        (url): url is string =>
          typeof url === "string" && url.trim().length > 0,
      )
    : [];
  const nextSourceUrls = [
    ...new Set([
      ...existingSourceUrls,
      ...(params.sources ?? [])
        .map((source) => source.url?.trim() ?? "")
        .filter((url) => url.length > 0),
    ]),
  ];

  const existingKeywords =
    typeof existingMetadata.keywords === "string"
      ? existingMetadata.keywords
      : null;
  const existingPublishedAt =
    typeof existingMetadata.published_at === "number"
      ? existingMetadata.published_at
      : null;
  const existingPageCount =
    typeof existingMetadata.page_count === "number"
      ? existingMetadata.page_count
      : null;
  const title = keepExistingMetadataValue(existingMetadata.title, params.title);
  const existingAuthors =
    Array.isArray(existingMetadata.authors) &&
    existingMetadata.authors.every((item) => typeof item === "string")
      ? existingMetadata.authors
      : [];
  const authors = keepExistingMetadataValue(
    existingAuthors,
    normalizeAuthorList(params.authors),
  );
  const keywords = keepExistingMetadataValue(
    existingKeywords,
    params.keywords ?? null,
  );
  const publishedAt = keepExistingMetadataValue(
    existingPublishedAt,
    params.publishedAt ?? null,
  );
  const pageCount = keepExistingMetadataValue(
    existingPageCount,
    params.pageCount ?? normalizedPages.length,
  );
  const mergedMetadata = {
    ...paramsMetadataWithoutLegacyFields,
    ...existingMetadataWithoutLegacyFields,
    canonical_fingerprint: normalizedCanonicalFingerprint,
    title,
    authors,
    keywords,
    published_at: publishedAt,
    page_count: pageCount,
    source_urls: nextSourceUrls,
  };

  const { error: updateEntityError } = await db
    .from("content_entities")
    .update({
      external_id: normalizedCanonicalFingerprint,
      metadata: toCommonJson(mergedMetadata),
    })
    .eq("id", params.contentEntityId)
    .eq("type", "pdf");

  if (updateEntityError) {
    throw updateEntityError;
  }

  const { error: deletePagesError } = await db
    .from("pdf_document_pages")
    .delete()
    .eq("content_entity_id", params.contentEntityId);

  if (deletePagesError) {
    throw deletePagesError;
  }

  if (normalizedPages.length > 0) {
    const { error: pageError } = await db.from("pdf_document_pages").insert(
      normalizedPages.map((page) => ({
        content_entity_id: params.contentEntityId,
        page_number: page.page_number,
        text: page.text,
      })),
    );

    if (pageError) {
      throw pageError;
    }
  }
}

export async function getPdfDocumentData(
  db: CommonDataClient,
  contentId: string,
  options: {
    user_id: string;
  },
  read?: StorageReadOptions,
): Promise<{
  entity: PdfContentEntity | undefined;
  pages: PdfDocumentPage[];
}> {
  read?.signal?.throwIfAborted();
  const userId = getUserId(options);
  const entity = (
    await getContentEntitiesByIds(
      db,
      [contentId],
      {
        user_id: userId,
      },
      read,
    )
  )[0] as PdfContentEntity | undefined;

  if (!entity || entity.type !== "pdf") {
    return { entity: undefined, pages: [] };
  }

  const resolvedContentEntityId = entity.id ?? contentId;

  const pages = await readDatabase(read, () =>
    db
      .from("pdf_document_pages")
      .select("page_number, text")
      .eq("content_entity_id", resolvedContentEntityId)
      .order("page_number", { ascending: true }),
  );

  return {
    entity: {
      ...entity,
      source_urls: entity.source_urls ?? [],
    },
    pages:
      pages?.map((page) => ({
        pageNumber: page.page_number,
        text: page.text ?? "",
      })) ?? [],
  };
}

export async function getPdfSearchSnippets(
  db: CommonDataClient,
  params: {
    contentIds: string[];
    query?: string;
    limitPerContent?: number;
    snippetLength?: number;
  },
  options: {
    user_id: string;
  },
  read?: StorageReadOptions,
): Promise<
  Record<
    string,
    Array<{
      pageNumber: number;
      text: string;
    }>
  >
> {
  read?.signal?.throwIfAborted();
  if (params.contentIds.length === 0) {
    return {};
  }

  const userId = getUserId(options);
  const snippetLength = Math.max(80, params.snippetLength ?? 240);
  const limitPerContent = Math.max(1, params.limitPerContent ?? 1);
  const requestedIds = [...new Set(params.contentIds)];
  const [
    { data: libraryRows, error: libraryRowsError },
    { data: contentRows, error: contentRowsError },
  ] = await Promise.all([
    readStorage(read, () =>
      db
        .from("user_content_entities")
        .select("id, content_id")
        .eq("user_id", userId)
        .in("id", requestedIds),
    ),
    readStorage(read, () =>
      db
        .from("user_content_entities")
        .select("id, content_id")
        .eq("user_id", userId)
        .in("content_id", requestedIds),
    ),
  ]);

  if (libraryRowsError) {
    throw libraryRowsError;
  }
  if (contentRowsError) {
    throw contentRowsError;
  }

  const contentIdByRequestedId = new Map<string, string>();
  for (const row of libraryRows ?? []) {
    contentIdByRequestedId.set(row.id, row.content_id);
  }
  for (const row of contentRows ?? []) {
    contentIdByRequestedId.set(row.content_id, row.content_id);
  }

  const resolvedContentIds = [...new Set(contentIdByRequestedId.values())];
  if (resolvedContentIds.length === 0) {
    return {};
  }

  const query = params.query?.trim().toLowerCase();
  const snippetsByResolvedContentId: Record<
    string,
    Array<{ pageNumber: number; text: string }>
  > = {};
  const remainingContentIds = new Set(resolvedContentIds);
  let cursor: { content_entity_id: string; page_number: number } | undefined;

  while (remainingContentIds.size > 0) {
    let pageQuery = db
      .from("pdf_document_pages")
      .select("content_entity_id, page_number, text")
      .in("content_entity_id", [...remainingContentIds])
      .order("page_number", { ascending: true })
      .order("content_entity_id", { ascending: true })
      .limit(200);
    if (cursor) {
      pageQuery = pageQuery.or(
        `page_number.gt.${cursor.page_number},and(page_number.eq.${cursor.page_number},content_entity_id.gt.${cursor.content_entity_id})`,
      );
    }

    const data = await readDatabase(read, () => pageQuery);
    cursor = data?.at(-1);
    if (!cursor) {
      break;
    }

    for (const row of data ?? []) {
      const contentId = row.content_entity_id;
      if (!remainingContentIds.has(contentId)) {
        continue;
      }

      const text = row.text ?? "";
      const matchIndex = query ? text.toLowerCase().indexOf(query) : 0;
      if (matchIndex < 0) {
        continue;
      }

      const snippetStart = Math.max(
        0,
        matchIndex - Math.floor(snippetLength / 3),
      );
      const snippets = (snippetsByResolvedContentId[contentId] ??= []);
      snippets.push({
        pageNumber: row.page_number,
        text: text.slice(snippetStart, snippetStart + snippetLength),
      });
      if (snippets.length >= limitPerContent) {
        remainingContentIds.delete(contentId);
      }
    }
  }

  const snippetsByRequestedId: Record<
    string,
    Array<{ pageNumber: number; text: string }>
  > = {};

  for (const requestedId of requestedIds) {
    const contentId = contentIdByRequestedId.get(requestedId);
    if (!contentId) {
      continue;
    }
    snippetsByRequestedId[requestedId] =
      snippetsByResolvedContentId[contentId] ?? [];
  }

  return snippetsByRequestedId;
}
