export { ContentViewerFilesStorage } from './content-viewer-files-storage'
export type {
    CachedContentViewerFile,
    ContentViewerFilesStorageInterface,
} from './types'

export function buildContentViewerFileCacheKey(params: {
    contentType: string
    scope: string
    value: string
}): string {
    return [
        'content-viewer-file',
        params.contentType,
        params.scope,
        params.value,
    ].join(':')
}
