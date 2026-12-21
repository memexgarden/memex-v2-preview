import {
    BrowserFileService,
    type BrowserFileServiceInterface,
} from '@/services/browser-file'

export function createBrowserFileService(): BrowserFileServiceInterface {
    return new BrowserFileService({
        get document() {
            return document
        },
        createFileReader: () => new FileReader(),
        createObjectUrl: (blob) => URL.createObjectURL(blob),
        revokeObjectUrl: (url) => URL.revokeObjectURL(url),
    })
}
