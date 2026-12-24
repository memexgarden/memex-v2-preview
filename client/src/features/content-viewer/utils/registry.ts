import { Effect } from "effect";
import type { ContentEntity } from "@app/common/features/page-interactions/types";
import { LANDING_DEMO_DEFAULT_SLUG } from "@app/common/features/demo-mode/types";
import type { PageInteractionsBackgroundRemoteInterface } from "@/features/page-interactions/logic/types";
import type { ImageUrlRuntimeConfig } from "@app/common/features/core/utils/runtime-config";
import { detectViewerContentType } from "./content-type";
import type { ViewerBackend, ViewerBackendSelectionContext } from "../types";
import { pdfViewerBackend } from "./pdf-backend";
import type { PdfViewerServices } from "./pdf-resolve";
import { unsupportedViewerBackend } from "../ui/unsupported-renderer";
import { youtubeViewerBackend } from "./youtube-backend";
import { webViewerBackend } from "./web-backend";

type GenericViewerBackend = ViewerBackend<
  ContentEntity,
  unknown,
  PageInteractionsBackgroundRemoteInterface,
  PdfViewerServices
>;

function eraseViewerBackendSpecificTypes<
  TEntity extends ContentEntity,
  TDocument,
  TPageInteractions extends object,
  TServices extends object | undefined,
>(
  backend: ViewerBackend<TEntity, TDocument, TPageInteractions, TServices>,
): GenericViewerBackend {
  return backend as unknown as GenericViewerBackend;
}

const viewerBackends: readonly GenericViewerBackend[] = [
  eraseViewerBackendSpecificTypes(pdfViewerBackend),
  eraseViewerBackendSpecificTypes(youtubeViewerBackend),
  eraseViewerBackendSpecificTypes(webViewerBackend),
  eraseViewerBackendSpecificTypes(unsupportedViewerBackend),
];

export type ViewerBackendResolution = {
  backend: GenericViewerBackend;
  contentEntity: ContentEntity | null;
  contentType: string | null;
  detectedContentType: string | null;
};

function selectViewerBackend(
  context: ViewerBackendSelectionContext,
): GenericViewerBackend {
  let fallbackBackend: GenericViewerBackend | null = null;

  for (const backend of viewerBackends) {
    if (!backend.matches(context)) {
      continue;
    }

    if (!backend.isFallback) {
      return backend;
    }

    fallbackBackend ??= backend;
  }

  if (fallbackBackend) {
    return fallbackBackend;
  }

  throw new Error("No viewer backend matched the current document");
}

export function resolveViewerBackend(params: {
  contentId?: string | null;
  demoId?: string | null;
  url?: string | null;
  publicNoteId?: string;
  publicToken?: string;
  sharedResourceId?: string;
  runtimeConfig: ImageUrlRuntimeConfig;
  bgModules: {
    pageInteractions: Pick<
      PageInteractionsBackgroundRemoteInterface,
      "getContentEntities"
    >;
  };
}): Effect.Effect<ViewerBackendResolution, unknown> {
  return Effect.gen(function* () {
    const contentId = params.contentId?.trim() || null;
    const url = params.url?.trim() || null;

    let contentEntity: ContentEntity | null = null;
    if (contentId) {
      const [nextContentEntity] = yield* Effect.tryPromise({
        try: (signal) =>
          params.bgModules.pageInteractions.getContentEntities(
            {
              contentIds: [contentId],
              includeHtml: params.demoId !== LANDING_DEMO_DEFAULT_SLUG,
              publicNoteId: params.publicNoteId,
              publicToken: params.publicToken,
              sharedResourceId: params.sharedResourceId,
            },
            { signal },
          ),
        catch: (error) => error,
      });
      contentEntity = nextContentEntity ?? null;
    }

    return yield* Effect.try({
      try: () => {
        const detectedContentType = url ? detectViewerContentType(url) : null;
        if (contentId && !contentEntity && !detectedContentType) {
          throw new Error(
            "Viewer content was not found or is not accessible for the current user",
          );
        }

        const contentType = contentEntity?.type ?? detectedContentType ?? null;
        const backend = selectViewerBackend({
          contentId,
          demoId: params.demoId,
          url,
          contentType,
          detectedContentType,
          contentEntity,
          runtimeConfig: params.runtimeConfig,
          bgModules: params.bgModules,
        });

        return { backend, contentEntity, contentType, detectedContentType };
      },
      catch: (error) => error,
    });
  });
}
