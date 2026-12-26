import { DeleteContentEntityLogic } from "~/features/page-interactions/logic/delete-content-entity-logic";
import { FetchPdfProxyLogic } from "~/features/page-interactions/logic/fetch-pdf-proxy-logic";
import { GetContentEntitiesLogic } from "~/features/page-interactions/logic/get-content-entities-logic";
import { GetContentReferencesLogic } from "~/features/page-interactions/logic/get-content-references-logic";
import { GetPdfSearchSnippetsLogic } from "~/features/page-interactions/logic/get-pdf-search-snippets-logic";
import type { ContentBillingLogic } from "~/features/entitlements/logic/content-billing-logic";
import { GetPdfViewerSourceLogic } from "~/features/page-interactions/logic/get-pdf-viewer-source-logic";
import { PatchContentEntityMetadataLogic } from "~/features/page-interactions/logic/patch-content-entity-metadata-logic";
import { PreparePdfSourceUploadLogic } from "~/features/page-interactions/logic/prepare-pdf-source-upload-logic";
import { SaveUserLibraryEntryLogic } from "~/features/page-interactions/logic/save-user-library-entry-logic";
import { SetAnnotationPrivateLogic } from "~/features/page-interactions/logic/set-annotation-private-logic";
import { runBoundaryEffect } from "../utils/boundary-effect";
import type { BackendLogicProps } from "../handlers/types";
import type { PageInteractionsRuntimeWorkflow } from "../handlers/page-interactions-workflow-types";
import type { SharingAccessWorkflow } from "../../sharing/types";

type ContentAccessWorkflow = Pick<
  PageInteractionsRuntimeWorkflow,
  | "deleteContentEntity"
  | "fetchPdfProxy"
  | "getContentEntities"
  | "getReferencesForContentId"
  | "getReferencedContentForContentId"
  | "getPdfSearchSnippets"
  | "getPdfViewerSource"
  | "patchContentEntityMetadata"
  | "preparePdfSourceUpload"
  | "saveUserLibraryEntry"
  | "setAnnotationPrivate"
>;

type ContentAccessProps = BackendLogicProps<
  | "contentBodies"
  | "pageInteractionObjects"
  | "pageInteractions"
  | "search"
  | "searchQdrant"
  | "sharing"
  | "user",
  "crypto" | "pageInteractions"
>;

/** The operations that read, edit and remove content that is already saved. */
export function createContentAccessWorkflow({
  storage,
  services,
  contentBilling,
  sharingAccessWorkflow,
  searchIndexing,
  pdfSourceStorageBucket,
}: ContentAccessProps & {
  contentBilling: Pick<ContentBillingLogic, "resolveLibrarySaveChargeMicros">;
  sharingAccessWorkflow: SharingAccessWorkflow;
  searchIndexing: ConstructorParameters<
    typeof DeleteContentEntityLogic
  >[0]["pageInteractionsRuntimeWorkflow"];
  pdfSourceStorageBucket: string;
}): ContentAccessWorkflow {
  const pdfViewerSource = new GetPdfViewerSourceLogic({
    storage,
    sourceStorageBucket: pdfSourceStorageBucket,
  });
  const patchContentEntityMetadata = new PatchContentEntityMetadataLogic({
    storage,
  });
  const preparePdfSourceUpload = new PreparePdfSourceUploadLogic({ storage });
  const saveUserLibraryEntry = new SaveUserLibraryEntryLogic({
    storage,
    services,
    isContentIdWithinSharedLibraryEntryReadScope: (params) =>
      sharingAccessWorkflow.isContentIdWithinSharedLibraryEntryReadScope({
        deps: { storage },
        ...params,
      }),
    resolveLibrarySaveChargeMicros:
      contentBilling.resolveLibrarySaveChargeMicros.bind(contentBilling),
  });
  const setAnnotationPrivate = new SetAnnotationPrivateLogic({ storage });
  const deleteContentEntityLogic = new DeleteContentEntityLogic({
    storage,
    pageInteractionsRuntimeWorkflow: searchIndexing,
  });
  const fetchPdfProxyLogic = new FetchPdfProxyLogic({
    service: services.pageInteractions,
  });
  const getContentEntitiesLogic = new GetContentEntitiesLogic({
    storage,
    services,
    sharingAccessWorkflow,
  });
  const getContentReferencesLogic = new GetContentReferencesLogic({
    storage,
    services,
    sharingAccessWorkflow,
  });
  const getPdfSearchSnippetsLogic = new GetPdfSearchSnippetsLogic({
    storage,
  });

  return {
    deleteContentEntity: (input) =>
      runBoundaryEffect(deleteContentEntityLogic.execute(input)),
    fetchPdfProxy: (input) => fetchPdfProxyLogic.execute(input),
    getContentEntities: (input) => getContentEntitiesLogic.execute(input),
    getReferencesForContentId: (input) =>
      getContentReferencesLogic.getReferences(input),
    getReferencedContentForContentId: (input) =>
      getContentReferencesLogic.getReferencedContent(input),
    getPdfSearchSnippets: (input) => getPdfSearchSnippetsLogic.execute(input),
    getPdfViewerSource: (params) => pdfViewerSource.execute(params),
    patchContentEntityMetadata: (params) =>
      runBoundaryEffect(patchContentEntityMetadata.execute(params)),
    preparePdfSourceUpload: (params) => preparePdfSourceUpload.execute(params),
    saveUserLibraryEntry: (params) => saveUserLibraryEntry.execute(params),
    setAnnotationPrivate: (params) =>
      runBoundaryEffect(setAnnotationPrivate.execute(params)),
  };
}
