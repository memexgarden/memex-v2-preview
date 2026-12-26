import { runHandlerEffect } from "../../core/handlers/handler-effect";
import type {
  FunctionHandlerDeps,
  FunctionHandlerOptions,
} from "../../core/handlers/types";
import type {
  GetPdfViewerSourceInput,
  GetPdfViewerSourceOutput,
} from "@app/common/features/page-interactions/handlers/types";
import { buildPublicSignedStorageUrl } from "../utils/build-public-signed-storage-url";

export { GetPdfViewerSourceLogic } from "../logic/get-pdf-viewer-source-logic";

export async function getPdfViewerSource(
  input: GetPdfViewerSourceInput,
  deps: FunctionHandlerDeps,
): Promise<GetPdfViewerSourceOutput> {
  return runHandlerEffect(
    deps.pageInteractionsRuntimeWorkflow.getPdfViewerSource({
      input,
      userId: deps.userId,
      resolvePublicSharedAccessContext: (publicToken) =>
        deps.sharingAccessWorkflow.resolvePublicSharedAccessContextEffect({
          deps,
          publicToken,
        }),
      isContentIdWithinSharedLibraryEntryReadScope: (scope) =>
        deps.sharingAccessWorkflow.isContentIdWithinSharedLibraryEntryReadScope(
          {
            deps,
            ...scope,
          },
        ),
      getPublicStorageUrl: (signedUrl) =>
        buildPublicSignedStorageUrl({ deps, signedUrl }),
    }),
    deps.request,
  );
}

export const getPdfViewerSourceOptions: FunctionHandlerOptions = {
  anonymousAccessAllowed: true,
};
