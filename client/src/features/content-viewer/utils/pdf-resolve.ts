import { Effect } from "effect";
import type {
  PdfContentEntity,
  PdfDocumentPage,
} from "@app/common/features/page-interactions/types";
import { mapPdfContentIdDeterministic } from "@app/common/features/core/utils/content/content-id-policy";
import { extractPdfXmpMetadataFromBytes } from "@/features/core/utils/pdf-xmp";
import { normalizePdfPublishedAt } from "@app/common/features/core/utils/content/normalize-pdf-published-at";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { PdfSourceServiceInterface } from "../services/types";
import type {
  ViewerDocumentResolution,
  ViewerBackendResolveParams,
} from "../types";
import {
  buildContentViewerFileCacheKey,
  type CachedContentViewerFile,
  type ContentViewerFilesStorageInterface,
} from "./file-cache-key";

type PdfMetadataResult = {
  info: Record<string, string | undefined>;
  metadata: {
    get(key: string): string | undefined;
  };
};

type ExtractedPdfData = {
  title: string;
  authors?: string[];
  keywords?: string;
  publishedAt?: number;
  pageCount: number;
  fingerprint: string;
  pages: PdfDocumentPage[];
  metadata: Record<string, unknown>;
};

const PDF_CONTENT_FILE_TYPE = "application/pdf";

/** A local PDF is not in the cache, so the person must choose the file. */
class LocalFileRequiredError extends Error {}

const pdfStep = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

export type PdfViewerDocument = {
  fingerprint: string;
  pageCount: number;
  getBytes(): Promise<Uint8Array>;
  getMetadata(): Promise<PdfMetadataResult>;
  destroy(): Promise<void>;
};

export type PdfViewerPageInteractions = Pick<
  PageInteractionsBackgroundRemoteInterface,
  "getPdfDocumentData" | "getPdfViewerSourceUrl"
>;

export interface PdfViewerServices {
  pdfSource: PdfSourceServiceInterface;
  /** The viewer then reads the PDF from its original address. */
  reportSourceUrlFailure(error: unknown): void;
}

export type PdfViewerResolveParams = ViewerBackendResolveParams<
  PdfViewerPageInteractions,
  PdfViewerServices
>;

function isLocalFilePdfUrl(url: string): boolean {
  return url.startsWith("file://");
}

function uniqueCacheKeys(cacheKeys: string[]): string[] {
  return [...new Set(cacheKeys.filter((cacheKey) => cacheKey.length > 0))];
}

function getContentViewerFilesStorage(
  storage: PdfViewerResolveParams["storage"],
): ContentViewerFilesStorageInterface {
  if (!storage?.contentViewerFiles) {
    throw new Error("Content viewer file storage is unavailable");
  }

  return storage.contentViewerFiles;
}

function buildPdfContentFileCacheKeys(params: {
  contentId?: string | null;
  contentEntity?: PdfContentEntity | null;
  sourceUrls: string[];
}): string[] {
  const contentEntityId = params.contentEntity?.id?.trim() ?? "";
  const contentId = params.contentId?.trim() ?? "";
  const fingerprint =
    params.contentEntity?.canonical_fingerprint?.trim() ??
    params.contentEntity?.external_id?.trim() ??
    "";
  const sourceUrls = params.sourceUrls
    .map((sourceUrl) => sourceUrl.trim())
    .filter((sourceUrl) => sourceUrl.length > 0);

  return uniqueCacheKeys([
    contentId
      ? buildContentViewerFileCacheKey({
          contentType: "pdf",
          scope: "content",
          value: contentId,
        })
      : "",
    contentEntityId
      ? buildContentViewerFileCacheKey({
          contentType: "pdf",
          scope: "content",
          value: contentEntityId,
        })
      : "",
    fingerprint
      ? buildContentViewerFileCacheKey({
          contentType: "pdf",
          scope: "fingerprint",
          value: fingerprint,
        })
      : "",
    ...sourceUrls.map((sourceUrl) =>
      buildContentViewerFileCacheKey({
        contentType: "pdf",
        scope: "source-url",
        value: sourceUrl,
      }),
    ),
  ]);
}

async function buildUnsavedPdfEntity(params: {
  sourceUrl: string;
  extracted: ExtractedPdfData;
}): Promise<PdfContentEntity> {
  const now = Date.now();
  const contentId = await mapPdfContentIdDeterministic({
    fingerprint: params.extracted.fingerprint,
  });
  return {
    id: contentId,
    type: "pdf",
    title: params.extracted.title,
    url: params.sourceUrl,
    authors: params.extracted.authors,
    keywords: params.extracted.keywords,
    published_at: params.extracted.publishedAt,
    ...(params.extracted.pageCount > 0
      ? { page_count: params.extracted.pageCount }
      : {}),
    canonical_fingerprint: params.extracted.fingerprint || undefined,
    external_id: params.extracted.fingerprint || undefined,
    created_at: now,
    updated_at: now,
    unsaved: true,
  } as PdfContentEntity;
}

function buildLocalPdfFileRequest(
  sourceUrl: string,
): ViewerDocumentResolution<PdfContentEntity, PdfViewerDocument> {
  const requestedLocalFileName = decodePdfSourceFileName(sourceUrl);

  return {
    status: "requires-user-file",
    fileRequest: {
      accept: "application/pdf,.pdf",
      buttonLabel: "Choose PDF File",
      message: requestedLocalFileName
        ? `Choose "${requestedLocalFileName}" to load this local PDF.`
        : "Choose the local PDF file to load it in the viewer.",
    },
  };
}

function normalizePdfAuthorList(author?: string): string[] {
  const normalizedAuthor = author?.trim();
  if (!normalizedAuthor) {
    return [];
  }

  return normalizedAuthor
    .split(/\s*(?:,|;|\band\b)\s*/i)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

export function decodePdfSourceFileName(sourceUrl: string): string | undefined {
  const rawFileName = sourceUrl.split("/").pop()?.trim();
  if (!rawFileName) {
    return undefined;
  }

  try {
    return decodeURIComponent(rawFileName);
  } catch {
    return rawFileName;
  }
}

function normalizeComparablePdfTitle(value: string): string {
  return value
    .trim()
    .replace(/\.pdf$/i, "")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

function shouldHydrateLocalPdfEntityTitle(params: {
  entity: PdfContentEntity;
  sourceUrl: string;
}): boolean {
  if (!isLocalFilePdfUrl(params.sourceUrl)) {
    return false;
  }

  const existingTitle = params.entity.title?.trim();
  if (!existingTitle) {
    return true;
  }

  const sourceFileName = decodePdfSourceFileName(params.sourceUrl);
  if (!sourceFileName) {
    return false;
  }

  return (
    normalizeComparablePdfTitle(existingTitle) ===
    normalizeComparablePdfTitle(sourceFileName)
  );
}

function applyPdfEntityTitle(
  entity: PdfContentEntity,
  nextTitle?: string,
): PdfContentEntity {
  const normalizedTitle = nextTitle?.trim();
  if (!normalizedTitle || normalizedTitle === entity.title?.trim()) {
    return entity;
  }

  return {
    ...entity,
    title: normalizedTitle,
  };
}

function buildPdfFingerprint(bytes: Uint8Array): string {
  let hash = 2166136261;
  for (const byte of bytes) {
    hash ^= byte;
    hash = Math.imul(hash, 16777619);
  }
  return `pdfium-${bytes.byteLength.toString(16)}-${(hash >>> 0).toString(16)}`;
}

function buildPdfMetadataFromBytes(bytes: Uint8Array): PdfMetadataResult {
  const xmpMetadata = extractPdfXmpMetadataFromBytes(bytes);
  const info = xmpMetadata?.pdfFileMetadata ?? {};

  return {
    info,
    metadata: {
      get: (key: string) => {
        if (key === "dc:title") {
          return info.Title;
        }
        return undefined;
      },
    },
  };
}

function getViewerDocumentPageCount(document: PdfViewerDocument): number {
  return document.pageCount;
}

function getViewerDocumentFingerprint(document: PdfViewerDocument): string {
  return document.fingerprint;
}

function readPdfContentFileBytes(params: {
  url: string;
  localFile?: File | null;
  cacheKeys: string[];
  storage: ContentViewerFilesStorageInterface;
  pdfSourceService: PdfViewerServices["pdfSource"];
}): Effect.Effect<Uint8Array, unknown> {
  const { url, localFile, cacheKeys, storage, pdfSourceService } = params;
  return Effect.gen(function* () {
    const cachedFile = yield* pdfStep(() => storage.getFile(cacheKeys));
    if (cachedFile) {
      return cachedFile.bytes;
    }

    if (isLocalFilePdfUrl(url)) {
      if (!localFile) {
        return yield* Effect.fail(new LocalFileRequiredError());
      }

      const bytes = new Uint8Array(
        yield* pdfStep(() => localFile.arrayBuffer()),
      );
      yield* pdfStep(() =>
        cachePdfContentFileBytes({ cacheKeys, sourceUrl: url, bytes, storage }),
      );
      return bytes;
    }

    const bytes = yield* Effect.interruptible(
      pdfSourceService.fetchPdfSource(url),
    );
    yield* pdfStep(() =>
      cachePdfContentFileBytes({ cacheKeys, sourceUrl: url, bytes, storage }),
    );
    return bytes;
  });
}

async function cachePdfContentFileBytes(params: {
  cacheKeys: string[];
  sourceUrl: string;
  bytes: Uint8Array;
  storage: ContentViewerFilesStorageInterface;
}): Promise<void> {
  const now = Date.now();
  const primaryCacheKey = params.cacheKeys[0];
  if (!primaryCacheKey) {
    return;
  }

  await params.storage.saveFile({
    cacheKey: primaryCacheKey,
    sourceUrl: params.sourceUrl,
    contentType: PDF_CONTENT_FILE_TYPE,
    bytes: params.bytes,
    byteLength: params.bytes.byteLength,
    createdAt: now,
    lastAccessed: now,
  });
}

async function cachePdfContentFileMetadataTitle(params: {
  cacheKeys: string[];
  sourceUrl: string;
  title?: string;
  bytes?: Uint8Array;
  storage: ContentViewerFilesStorageInterface;
}): Promise<void> {
  const metadataTitle = params.title?.trim();
  const primaryCacheKey = params.cacheKeys[0];
  if (!metadataTitle || !primaryCacheKey) {
    return;
  }

  const existingFile = await params.storage.getFile(params.cacheKeys);
  const bytes = existingFile?.bytes ?? params.bytes;
  if (!bytes) {
    return;
  }

  const now = Date.now();
  await params.storage.saveFile({
    cacheKey: existingFile?.cacheKey ?? primaryCacheKey,
    sourceUrl: existingFile?.sourceUrl ?? params.sourceUrl,
    contentType: existingFile?.contentType ?? PDF_CONTENT_FILE_TYPE,
    bytes,
    byteLength: existingFile?.byteLength ?? bytes.byteLength,
    metadataTitle,
    createdAt: existingFile?.createdAt ?? now,
    lastAccessed: now,
  });
}

function getCachedPdfFileMetadataTitle(
  cachedFile: CachedContentViewerFile | null | undefined,
): string | undefined {
  const title = cachedFile?.metadataTitle?.trim();
  return title?.length ? title : undefined;
}

function resolveLocalPdfEntityTitle(params: {
  entity: PdfContentEntity;
  sourceUrl: string;
  document: PdfViewerDocument;
  cacheKeys: string[];
  storage: ContentViewerFilesStorageInterface;
}): Effect.Effect<PdfContentEntity, unknown> {
  const { entity, sourceUrl, document, cacheKeys, storage } = params;
  if (!shouldHydrateLocalPdfEntityTitle(params)) {
    return Effect.succeed(entity);
  }

  return Effect.gen(function* () {
    const cachedFile = yield* pdfStep(() => storage.getFile(cacheKeys));
    const cachedTitle = getCachedPdfFileMetadataTitle(cachedFile);
    if (cachedTitle) {
      return applyPdfEntityTitle(entity, cachedTitle);
    }

    const extracted = yield* pdfStep(() =>
      extractPdfMetadataFromViewerDocument(document, sourceUrl),
    );
    yield* pdfStep(async () =>
      cachePdfContentFileMetadataTitle({
        cacheKeys,
        sourceUrl,
        title: extracted.title,
        bytes: await document.getBytes(),
        storage,
      }),
    );

    return applyPdfEntityTitle(entity, extracted.title);
  });
}

type PdfViewerDocumentSource = {
  url: string;
  localFile?: File | null;
  cacheKeys: string[];
  storage: ContentViewerFilesStorageInterface;
  pdfSourceService: PdfViewerServices["pdfSource"];
};

function createPdfViewerDocument(
  params: PdfViewerDocumentSource,
  data: Uint8Array,
): PdfViewerDocument {
  const fingerprint = buildPdfFingerprint(data);
  let metadataPromise: Promise<PdfMetadataResult> | null = null;

  return {
    fingerprint,
    pageCount: 0,
    getBytes: async () => data,
    getMetadata: () => {
      metadataPromise ??= Promise.resolve(buildPdfMetadataFromBytes(data)).then(
        async (metadata) => {
          const metadataTitle =
            metadata.info.Title?.trim() ??
            metadata.metadata.get("dc:title")?.trim();
          if (metadataTitle) {
            await cachePdfContentFileMetadataTitle({
              cacheKeys: params.cacheKeys,
              sourceUrl: params.url,
              title: metadataTitle,
              bytes: data,
              storage: params.storage,
            });
          }

          return metadata;
        },
      );
      return metadataPromise;
    },
    destroy: async () => undefined,
  };
}

/** Gives null when the person must choose the local file first. */
function loadPdfViewerDocument(
  params: PdfViewerDocumentSource,
): Effect.Effect<PdfViewerDocument | null, unknown> {
  return readPdfContentFileBytes(params).pipe(
    Effect.map((data) => createPdfViewerDocument(params, data)),
    Effect.catch((error) =>
      error instanceof LocalFileRequiredError
        ? Effect.succeed(null)
        : Effect.fail(error),
    ),
  );
}

/** Destroys the document when the work fails or stops before it has an owner. */
function withPdfDocument<A>(
  document: PdfViewerDocument,
  work: Effect.Effect<A, unknown>,
): Effect.Effect<A, unknown> {
  return work.pipe(
    Effect.onError(() => Effect.promise(() => document.destroy())),
  );
}

function resolveSavedPdfSourceUrl(
  params: PdfViewerResolveParams,
  contentEntity: PdfContentEntity,
): Effect.Effect<string | null> {
  const contentId = params.contentId ?? contentEntity.id?.trim();
  if (!contentId) {
    return Effect.succeed(null);
  }

  return pdfStep(() =>
    params.bgModules.pageInteractions.getPdfViewerSourceUrl({
      contentId,
      publicToken: params.publicToken,
      sharedResourceId: params.sharedResourceId,
    }),
  ).pipe(
    Effect.map(({ sourceUrl }) => sourceUrl?.trim() || null),
    Effect.catch((error) => {
      params.services.reportSourceUrlFailure(error);
      return Effect.succeed(null);
    }),
  );
}

async function extractPdfMetadataFromViewerDocument(
  document: PdfViewerDocument,
  sourceUrl: string,
): Promise<ExtractedPdfData> {
  const metadata = await document.getMetadata().catch(() => null);
  return extractPdfMetadata({
    metadata,
    fingerprint: getViewerDocumentFingerprint(document),
    pageCount: getViewerDocumentPageCount(document),
    sourceUrl,
  });
}

function extractPdfMetadata(params: {
  metadata: PdfMetadataResult | null;
  fingerprint: string;
  pageCount: number;
  sourceUrl: string;
}): ExtractedPdfData {
  const { metadata, fingerprint, pageCount, sourceUrl } = params;
  const pdfInfo = metadata?.info;

  return {
    title:
      pdfInfo?.Title ||
      metadata?.metadata?.get?.("dc:title") ||
      sourceUrl.split("/").pop() ||
      "Untitled PDF",
    authors: normalizePdfAuthorList(pdfInfo?.Author),
    keywords: pdfInfo?.Keywords,
    publishedAt: normalizePdfPublishedAt(pdfInfo?.CreationDate),
    pageCount,
    fingerprint,
    pages: [],
    metadata: {
      pdf_file_metadata: pdfInfo ?? {},
    },
  };
}

type PdfViewerDocumentResolution = ViewerDocumentResolution<
  PdfContentEntity,
  PdfViewerDocument
>;

function resolveSavedPdfDocument(params: {
  request: PdfViewerResolveParams;
  contentEntity: PdfContentEntity;
  storage: ContentViewerFilesStorageInterface;
}): Effect.Effect<PdfViewerDocumentResolution, unknown> {
  const { request, contentEntity, storage } = params;
  return Effect.gen(function* () {
    const originalSourceUrl = contentEntity.url?.trim();
    if (!originalSourceUrl) {
      return yield* Effect.fail(new Error("Saved PDF is missing a source URL"));
    }

    const storageSourceUrl = request.localFile
      ? null
      : yield* resolveSavedPdfSourceUrl(request, contentEntity);
    const sourceUrl = storageSourceUrl ?? originalSourceUrl;
    const cacheKeys = buildPdfContentFileCacheKeys({
      contentId: request.contentId,
      contentEntity,
      sourceUrls: [sourceUrl, originalSourceUrl],
    });

    const document = yield* loadPdfViewerDocument({
      url: sourceUrl,
      localFile: request.localFile,
      cacheKeys,
      storage,
      pdfSourceService: request.services.pdfSource,
    });
    if (!document) {
      return buildLocalPdfFileRequest(sourceUrl);
    }

    const entity = yield* withPdfDocument(
      document,
      resolveLocalPdfEntityTitle({
        entity: contentEntity,
        sourceUrl: originalSourceUrl,
        document,
        cacheKeys,
        storage,
      }),
    );
    return {
      status: "resolved",
      resolvedDocument: { entity, sourceUrl, document },
    };
  });
}

export function resolvePdfViewerDocument(
  params: PdfViewerResolveParams,
): Effect.Effect<PdfViewerDocumentResolution, unknown> {
  const resolution: Effect.Effect<PdfViewerDocumentResolution, unknown> =
    Effect.gen(function* () {
      const storage = yield* Effect.try({
        try: () => getContentViewerFilesStorage(params.storage),
        catch: (error) => error,
      });

      if (params.contentEntity?.type === "pdf") {
        return yield* resolveSavedPdfDocument({
          request: params,
          contentEntity: params.contentEntity,
          storage,
        });
      }

      const { contentId } = params;
      if (contentId) {
        const { entity } = yield* pdfStep(() =>
          params.bgModules.pageInteractions.getPdfDocumentData({
            contentId,
            publicToken: params.publicToken,
            sharedResourceId: params.sharedResourceId,
          }),
        );

        if (!entity || entity.type !== "pdf") {
          return yield* Effect.fail(new Error("Saved PDF could not be loaded"));
        }
        return yield* resolveSavedPdfDocument({
          request: params,
          contentEntity: entity,
          storage,
        });
      }

      const sourceUrl = params.url?.trim();
      if (!sourceUrl) {
        return yield* Effect.fail(
          new Error("PDF viewer requires either a contentId or a URL"),
        );
      }

      const document = yield* loadPdfViewerDocument({
        url: sourceUrl,
        localFile: params.localFile,
        cacheKeys: buildPdfContentFileCacheKeys({
          sourceUrls: [sourceUrl],
        }),
        storage,
        pdfSourceService: params.services.pdfSource,
      });
      if (!document) {
        return buildLocalPdfFileRequest(sourceUrl);
      }

      const entity = yield* withPdfDocument(
        document,
        pdfStep(async () =>
          buildUnsavedPdfEntity({
            sourceUrl,
            extracted: await extractPdfMetadataFromViewerDocument(
              document,
              sourceUrl,
            ),
          }),
        ),
      );
      return {
        status: "resolved",
        resolvedDocument: { entity, sourceUrl, document },
      };
    });
  // The person chose this file. The cache keeps it, also after they leave, so
  // they do not have to choose it again.
  return params.localFile ? Effect.uninterruptible(resolution) : resolution;
}
