import type {
    ContentViewerPageInputs,
    ContentViewerPageLogicState,
} from './page-model'
export function createViewerInitialState(
    props: ContentViewerPageInputs,
): ContentViewerPageLogicState {
    return {
        viewerNotesSharedResourceId: props.viewerSharedResourceId ?? null,
        loadState: 'pristine',
        loadError: null,
        fileRequest: null,
        backendContentEntity: null,
        resolution: null,
        documentRenderCycle: 0,
        selectedLocalFile: null,
        pdfDownloadState: 'pristine',
        pdfDownloadError: null,
        isViewerSidebarResizing: false,
    }
}
