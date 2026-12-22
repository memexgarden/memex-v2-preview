import type { PdfSourceStorageReference } from "@app/common/features/page-interactions/cloud-functions/types";
import type {
  ContentEntity,
  PdfDocumentPage,
} from "@app/common/features/page-interactions/types";
import type { RemotePdfSource } from "../services/types";
import { getContentEntities } from "./content-entity-queries";
import type {
  OperationContext,
  PageInteractionsBackgroundDeps,
} from "./operation-context";
import {
  encodeBytesToBase64,
  inferPdfSourceFileName,
} from "./pdf-source-file-name";
import { getPublicTokenReadCallOptions } from "./public-token-read-call-options";
import { RemoteMediaHttpError } from "./remote-media-http-error";
import { SignedObjectUploadError } from "./signed-object-upload-error";
import { requireCurrentUserId } from "./require-current-user-id";

async function uploadSignedObject(
  deps: PageInteractionsBackgroundDeps,
  params: {
    signedUploadUrl: string;
    bytes: Uint8Array;
    mimeType: string;
    failureMessage: string;
  },
): Promise<void> {
  try {
    await deps.signedObjectUploadStorage.upload({
      signedUploadUrl: params.signedUploadUrl,
      bytes: params.bytes,
      mimeType: params.mimeType,
    });
  } catch (error) {
    if (error instanceof SignedObjectUploadError) {
      throw new Error(`${params.failureMessage}: ${error.status}`);
    }
    throw error;
  }
}

export async function uploadPdfSourceForIngestion(
  ctx: OperationContext,
  params: {
    sourceFileName?: string;
    bytes: Uint8Array;
  },
): Promise<PdfSourceStorageReference> {
  const upload = await ctx.deps.services.cloudFunctions.callFunction(
    "prepare-pdf-source-upload",
    {
      sourceFileName: params.sourceFileName,
    },
  );
  const bytes =
    params.bytes instanceof Uint8Array
      ? params.bytes
      : new Uint8Array(params.bytes);
  await uploadSignedObject(ctx.deps, {
    signedUploadUrl: upload.signedUploadUrl,
    bytes,
    mimeType: "application/pdf",
    failureMessage: "Failed to upload PDF source",
  });

  return {
    bucket: upload.bucket,
    temporaryUploadId: upload.temporaryUploadId,
    storagePath: upload.storagePath,
    ...(params.sourceFileName ? { sourceFileName: params.sourceFileName } : {}),
  };
}

export async function fetchPdfBytesByUrl(
  ctx: OperationContext,
  params: { url: string },
): Promise<{
  pdfBase64: string;
  sourceUrl: string;
  sourceFileName?: string;
}> {
  const sourceUrl = params.url.trim();
  if (!sourceUrl) {
    throw new Error("PDF URL is required");
  }

  let remotePdf: RemotePdfSource;
  try {
    remotePdf = await ctx.deps.remoteMediaService.fetchPdfSource(sourceUrl);
  } catch (error) {
    if (error instanceof RemoteMediaHttpError && error.operation === "pdf") {
      throw new Error(
        `Failed to fetch PDF (${error.status} ${error.statusText})`,
      );
    }
    throw error;
  }
  const bytes = remotePdf.bytes;
  if (bytes.byteLength === 0) {
    throw new Error("Fetched PDF is empty");
  }

  const resolvedSourceUrl = remotePdf.resolvedSourceUrl;
  const sourceFileName = inferPdfSourceFileName({
    contentDisposition: remotePdf.contentDisposition,
    sourceUrl: resolvedSourceUrl,
  });

  return {
    pdfBase64: encodeBytesToBase64(bytes),
    sourceUrl: resolvedSourceUrl,
    ...(sourceFileName ? { sourceFileName } : {}),
  };
}

export async function getPdfSearchSnippets(
  ctx: OperationContext,
  params: {
    contentIds: string[];
    query?: string;
    limitPerContent?: number;
    snippetLength?: number;
  },
): Promise<
  Record<
    string,
    Array<{
      pageNumber: number;
      text: string;
    }>
  >
> {
  const result = await ctx.deps.services.cloudFunctions.callFunction(
    "get-pdf-search-snippets",
    params,
  );
  return result.snippetsByContentId;
}

export async function getPdfDocumentData(
  ctx: OperationContext,
  params: {
    contentId: string;
    publicToken?: string;
    sharedResourceId?: string;
  },
): Promise<{ entity: ContentEntity | null; pages: PdfDocumentPage[] }> {
  if (params.publicToken?.trim() || params.sharedResourceId?.trim()) {
    const [entity] = await getContentEntities(ctx, {
      contentIds: [params.contentId],
      publicToken: params.publicToken,
      sharedResourceId: params.sharedResourceId,
    });
    return {
      entity: entity ?? null,
      pages: [],
    };
  }

  const userId = await requireCurrentUserId(ctx.deps);
  const { entity, pages } =
    await ctx.deps.storage.pageInteractions.getPdfDocumentData(
      params.contentId,
      { user_id: userId },
    );
  return {
    entity: entity ?? null,
    pages,
  };
}

export async function getPdfViewerSourceUrl(
  ctx: OperationContext,
  params: {
    contentId: string;
    publicToken?: string;
    sharedResourceId?: string;
  },
): Promise<{ sourceUrl: string | null }> {
  return ctx.deps.services.cloudFunctions.callFunction(
    "get-pdf-viewer-source",
    params,
    getPublicTokenReadCallOptions(params.publicToken),
  );
}
