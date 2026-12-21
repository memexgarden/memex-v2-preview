export interface BrowserFileServiceInterface {
    readBlobAsText(blob: Blob): Promise<string>
    readBlobAsDataUrl(blob: Blob): Promise<string>
    createObjectUrl(blob: Blob): string
    revokeObjectUrl(objectUrl: string): void
    triggerDownload(params: {
        objectUrl: string
        filename: string
        hidden?: boolean
        detached?: boolean
    }): void
}

export interface BrowserFileServiceDeps {
    document: Document
    createFileReader: () => FileReader
    createObjectUrl: (blob: Blob) => string
    revokeObjectUrl: (objectUrl: string) => void
}

export class BrowserFileService implements BrowserFileServiceInterface {
    constructor(private readonly deps: BrowserFileServiceDeps) {}

    readBlobAsText(blob: Blob): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = this.deps.createFileReader()
            reader.addEventListener('load', () => {
                resolve(reader.result?.toString() ?? '')
            })
            reader.addEventListener('error', () => reject(reader.error))
            reader.addEventListener('abort', () => {
                reject(new DOMException('File read was aborted.', 'AbortError'))
            })
            reader.readAsText(blob)
        })
    }

    readBlobAsDataUrl(blob: Blob): Promise<string> {
        return new Promise((resolve, reject) => {
            const reader = this.deps.createFileReader()
            reader.addEventListener('load', () => {
                resolve(reader.result?.toString() ?? '')
            })
            reader.addEventListener('error', reject)
            reader.readAsDataURL(blob)
        })
    }

    createObjectUrl(blob: Blob): string {
        return this.deps.createObjectUrl(blob)
    }

    revokeObjectUrl(objectUrl: string): void {
        this.deps.revokeObjectUrl(objectUrl)
    }

    triggerDownload(params: {
        objectUrl: string
        filename: string
        hidden?: boolean
        detached?: boolean
    }): void {
        const link = this.deps.document.createElement('a')
        if (!params.detached) {
            link.dataset.testid = 'browser-file-download-link'
        }
        link.href = params.objectUrl
        link.download = params.filename
        if (params.detached) {
            link.click()
            return
        }

        if (params.hidden) {
            link.style.visibility = 'hidden'
        }

        this.deps.document.body.appendChild(link)
        link.click()
        link.remove()
    }
}
