import { Effect } from "effect";
import { runBoundaryEffect } from "@app/common/features/core/utils/boundary-effect";
import { cacheRead } from "@/features/core/utils/cache-read";
import { runRpcRead } from "@/features/core/utils/rpc/run-rpc-read";
import type { PdfSourceStorageReference } from "@app/common/features/page-interactions/handlers/types";
import type {
  ContentEntity,
  PdfDocumentPage,
} from "@app/common/features/page-interactions/types";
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

const tryAsync = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (error) => error });

function uploadSignedObject(
  deps: PageInteractionsBackgroundDeps,
  {
    failureMessage,
    ...upload
  }: {
    signedUploadUrl: string;
    bytes: Uint8Array;
    mimeType: string;
    failureMessage: string;
  },
): Effect.Effect<void, unknown> {
  return deps.signedObjectUploadStorage
    .upload(upload)
    .pipe(
      Effect.mapError((error) =>
        error instanceof SignedObjectUploadError
          ? new Error(`${failureMessage}: ${error.status}`)
          : error,
      ),
    );
}

/**
 * The user adds this file, so the upload also ends after the view closes.
 * Rejects before the upload when `expectedUserId` is not the current account.
 */
export function uploadPdfSourceForIngestion(
  ctx: OperationContext,
  params: {
    sourceFileName?: string;
    bytes: Uint8Array;
    expectedUserId?: string;
  },
): Promise<PdfSourceStorageReference> {
  return runBoundaryEffect(
    Effect.gen(function* () {
      const { expectedUserId } = params;
      if (expectedUserId !== undefined) {
        yield* tryAsync(() => requireCurrentUserId(ctx.deps, expectedUserId));
      }
      const upload = yield* tryAsync(() =>
        ctx.deps.services.cloudFunctions.callFunction(
          "prepare-pdf-source-upload",
          {
            sourceFileName: params.sourceFileName,
          },
        ),
      );
      const bytes =
        params.bytes instanceof Uint8Array
          ? params.bytes
          : new Uint8Array(params.bytes);
      yield* uploadSignedObject(ctx.deps, {
        signedUploadUrl: upload.signedUploadUrl,
        bytes,
        mimeType: "application/pdf",
        failureMessage: "Failed to upload PDF source",
      });

      return {
        bucket: upload.bucket,
        temporaryUploadId: upload.temporaryUploadId,
        storagePath: upload.storagePath,
        ...(params.sourceFileName
          ? { sourceFileName: params.sourceFileName }
          : {}),
      };
    }),
  );
}

/** Downloads the PDF until the caller or the background stops. */
export function fetchPdfBytesByUrl(
  ctx: OperationContext,
  params: { url: string },
): Promise<{
  pdfBase64: string;
  sourceUrl: string;
  sourceFileName?: string;
}> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.gen(function* () {
        const requestedUrl = params.url.trim();
        if (!requestedUrl) {
          return yield* Effect.fail(new Error("PDF URL is required"));
        }

        const {
          bytes,
          contentDisposition,
          resolvedSourceUrl: sourceUrl,
        } = yield* ctx.deps.remoteMediaService
          .fetchPdfSource(requestedUrl)
          .pipe(
            Effect.mapError((error) =>
              error instanceof RemoteMediaHttpError && error.operation === "pdf"
                ? new Error(
                    `Failed to fetch PDF (${error.status} ${error.statusText})`,
                  )
                : error,
            ),
          );
        if (bytes.byteLength === 0) {
          return yield* Effect.fail(new Error("Fetched PDF is empty"));
        }

        const sourceFileName = inferPdfSourceFileName({
          contentDisposition,
          sourceUrl,
        });
        return {
          pdfBase64: encodeBytesToBase64(bytes),
          sourceUrl,
          ...(sourceFileName ? { sourceFileName } : {}),
        };
      }),
      signal,
    ),
  );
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

export function getPdfDocumentData(
  ctx: OperationContext,
  params: {
    contentId: string;
    publicToken?: string;
    sharedResourceId?: string;
  },
): Promise<{ entity: ContentEntity | null; pages: PdfDocumentPage[] }> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      Effect.gen(function* () {
        if (params.publicToken?.trim() || params.sharedResourceId?.trim()) {
          const [entity] = yield* tryAsync(() =>
            getContentEntities(ctx, {
              contentIds: [params.contentId],
              publicToken: params.publicToken,
              sharedResourceId: params.sharedResourceId,
            }),
          );
          return { entity: entity ?? null, pages: [] };
        }

        const userId = yield* tryAsync(() => requireCurrentUserId(ctx.deps));
        const { entity, pages } = yield* tryAsync(() =>
          ctx.deps.storage.pageInteractions.getPdfDocumentData(
            params.contentId,
            { user_id: userId },
          ),
        );
        return { entity: entity ?? null, pages };
      }),
      signal,
    ),
  );
}

export function getPdfViewerSourceUrl(
  ctx: OperationContext,
  params: {
    contentId: string;
    publicToken?: string;
    sharedResourceId?: string;
  },
): Promise<{ sourceUrl: string | null }> {
  return ctx.withRpcReadSignal((signal) =>
    runRpcRead(
      cacheRead((read) =>
        ctx.deps.services.cloudFunctions.callFunction(
          "get-pdf-viewer-source",
          params,
          {
            ...getPublicTokenReadCallOptions(params.publicToken),
            signal: read,
          },
        ),
      ),
      signal,
    ),
  );
}
