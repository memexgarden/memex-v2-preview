import type {
  KindleBookImportSource,
  KindleImportAnnotation,
  KindleImportBook,
  KindleImportMediaType,
} from "@app/common/features/books/types";
import { normalizeKindleCoverUrl } from "@app/common/features/core/utils/content/kindle-cover-url";
import {
  isRecord,
  pickString,
  pickStringArray,
  type UnknownRecord,
} from "./kindle-import-helpers";
import { normalizeMarketplaceDomain } from "./kindle-marketplace-domain";

export type ExtractedKindlePayload = {
  books: KindleImportBook[];
  annotations: KindleImportAnnotation[];
  loggedOut?: boolean;
  diagnostics?: unknown;
};

export function classifyKindleLibraryItem(
  record: UnknownRecord,
): KindleImportMediaType | null {
  const joinedSignals = [
    pickString(record, [
      "resourceType",
      "contentType",
      "productType",
      "format",
    ]),
    pickString(record, ["originType"]),
    pickString(record, ["binding"]),
    pickString(record, ["title", "bookTitle", "productTitle"]),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  if (
    /\b(sample|magazine|newspaper|periodical|comic|manga)\b/.test(
      joinedSignals,
    ) ||
    record.mangaOrComicAsin === true
  ) {
    return null;
  }

  if (/\b(audible|audio\s*book|audiobook|audio)\b/.test(joinedSignals)) {
    return "audiobook";
  }

  if (
    joinedSignals.length === 0 ||
    /\b(ebook|e-book|book|ebok|kindle)\b/.test(joinedSignals)
  ) {
    return "book";
  }

  return null;
}

export function mergeBooks(books: KindleImportBook[]): KindleImportBook[] {
  const merged = new Map<string, KindleImportBook>();
  for (const book of books) {
    const asin = book.asin ?? book.kindleBookId ?? book.title;
    const key = `${normalizeMarketplaceDomain(book.marketplaceDomain)}:${asin.toUpperCase()}`;
    const existing = merged.get(key);
    merged.set(key, {
      ...existing,
      ...book,
      authors: book.authors?.length ? book.authors : existing?.authors,
      isbns: [...new Set([...(existing?.isbns ?? []), ...(book.isbns ?? [])])],
      sourceLabels: [
        ...new Set([
          ...(existing?.sourceLabels ?? []),
          ...(book.sourceLabels ?? []),
        ]),
      ],
    });
  }
  return [...merged.values()];
}

function htmlDecode(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function stripTags(value: string): string {
  return htmlDecode(value.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).trim();
}

export function looksLoggedOut(text: string): boolean {
  const normalized = text.toLowerCase();
  return (
    /\bsign\s*[- ]?\s*in\b/.test(normalized) &&
    (normalized.includes("amazon") || normalized.includes("kindle")) &&
    !normalized.includes("kp-notebook")
  );
}

function extractBooksFromJson(
  value: unknown,
  marketplaceDomain: string,
  sourceLabel: KindleBookImportSource,
  depth = 0,
): KindleImportBook[] {
  if (depth > 8) {
    return [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      extractBooksFromJson(item, marketplaceDomain, sourceLabel, depth + 1),
    );
  }
  if (!isRecord(value)) {
    return [];
  }

  const title = pickString(value, [
    "title",
    "bookTitle",
    "productTitle",
    "name",
    "displayTitle",
  ]);
  const asin = pickString(value, ["asin", "ASIN", "productAsin", "contentId"]);
  const kindleBookId = pickString(value, ["bookId", "book_id", "titleId"]);
  const authors = pickStringArray(value, ["authors", "author", "creators"]);
  const narrators = pickStringArray(value, ["narrators", "narrator"]);
  const coverUrl = normalizeKindleCoverUrl(
    pickString(value, [
      "coverUrl",
      "cover_url",
      "imageUrl",
      "thumbnailUrl",
      "productUrl",
    ]),
  );
  const mediaType = classifyKindleLibraryItem(value);
  const books: KindleImportBook[] = [];

  if (title && (asin || kindleBookId) && mediaType) {
    books.push({
      title,
      authors,
      narrators,
      asin,
      kindleBookId,
      marketplaceDomain,
      coverUrl,
      mediaType,
      sourceLabels: [sourceLabel],
    });
  }

  for (const child of Object.values(value)) {
    if (typeof child === "object" && child != null) {
      books.push(
        ...extractBooksFromJson(
          child,
          marketplaceDomain,
          sourceLabel,
          depth + 1,
        ),
      );
    }
  }
  return books;
}

function extractJsonBlocks(text: string): unknown[] {
  const blocks: unknown[] = [];
  const scriptJsonRegex =
    /<script[^>]+type=["']application\/json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of text.matchAll(scriptJsonRegex)) {
    try {
      blocks.push(JSON.parse(htmlDecode(match[1])));
    } catch {
      // Ignore non-JSON application/json script payloads.
    }
  }

  const assignmentRegex =
    /(?:window\.)?(?:__INITIAL_STATE__|__NEXT_DATA__|ueData|P)\s*=\s*(\{[\s\S]{50,}?\});/g;
  for (const match of text.matchAll(assignmentRegex)) {
    try {
      blocks.push(JSON.parse(match[1]));
    } catch {
      // Amazon pages frequently contain JS object literals, not strict JSON.
    }
  }
  return blocks;
}

export function extractBooksFromHtml(
  html: string,
  marketplaceDomain: string,
  sourceLabel: KindleBookImportSource,
): KindleImportBook[] {
  const books: KindleImportBook[] = [];
  for (const json of extractJsonBlocks(html)) {
    books.push(...extractBooksFromJson(json, marketplaceDomain, sourceLabel));
  }

  if (sourceLabel === "purchase_history") {
    return mergeBooks(books);
  }

  const asinLinkRegex =
    /<a[^>]+href=["'][^"']*(?:asin=|\/dp\/|\/gp\/product\/)([A-Z0-9]{10})[^"']*["'][^>]*>([\s\S]{0,600}?)<\/a>/gi;
  for (const match of html.matchAll(asinLinkRegex)) {
    const title = stripTags(match[2]);
    if (!title) {
      continue;
    }
    books.push({
      title,
      asin: match[1],
      marketplaceDomain,
      mediaType: "book",
      sourceLabels: [sourceLabel],
    });
  }

  const dataAsinRegex =
    /data-asin=["']([A-Z0-9]{10})["'][\s\S]{0,1200}?(?:aria-label|title)=["']([^"']+)["']/gi;
  for (const match of html.matchAll(dataAsinRegex)) {
    books.push({
      title: htmlDecode(match[2]),
      asin: match[1],
      marketplaceDomain,
      mediaType: "book",
      sourceLabels: [sourceLabel],
    });
  }

  return mergeBooks(books);
}
