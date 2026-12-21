import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type {
    GetPdfViewerSourceInput,
    GetPdfViewerSourceOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { buildPublicSignedStorageUrl } from '../utils/build-public-signed-storage-url'

export { GetPdfViewerSourceLogic } from '../logic/get-pdf-viewer-source-logic'

export async function getPdfViewerSource(
    input: GetPdfViewerSourceInput,
    deps: FunctionHandlerDeps,
): Promise<GetPdfViewerSourceOutput> {
    return deps.pageInteractionsRuntimeWorkflow.getPdfViewerSource({
        input,
        userId: deps.userId,
        resolvePublicSharedAccessContext: (publicToken) =>
            deps.sharingAccessWorkflow.resolvePublicSharedAccessContext({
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
    })
}

export const getPdfViewerSourceOptions: FunctionHandlerOptions = {
    anonymousAccessAllowed: true,
}
