export interface NativeSharedFileServiceInterface {
    readAsDataUrl(
        path: string,
        options?: { timeoutMs?: number },
    ): Promise<string>
}

export class NativeSharedFileService implements NativeSharedFileServiceInterface {
    constructor(
        private readonly createRequest: () => XMLHttpRequest,
        private readonly createReader: () => FileReader,
    ) {}

    readAsDataUrl(
        path: string,
        options?: { timeoutMs?: number },
    ): Promise<string> {
        return new Promise((resolve, reject) => {
            const request = this.createRequest()
            request.onerror = () =>
                reject(new Error('Failed to load shared file'))
            request.ontimeout = () =>
                reject(new Error('Timed out loading shared file'))
            request.onload = () => {
                const status = request.status
                if (status !== 0 && (status < 200 || status >= 300)) {
                    reject(
                        new Error(
                            `Unexpected shared file response status: ${status}`,
                        ),
                    )
                    return
                }
                const blob = request.response
                if (!(blob instanceof Blob)) {
                    reject(
                        new Error('Shared file response did not return a Blob'),
                    )
                    return
                }
                const reader = this.createReader()
                reader.onerror = () =>
                    reject(new Error('Failed to read shared file'))
                reader.onloadend = () => {
                    if (typeof reader.result !== 'string') {
                        reject(
                            new Error('Shared file read returned no data URL'),
                        )
                        return
                    }
                    resolve(reader.result)
                }
                reader.readAsDataURL(blob)
            }
            request.responseType = 'blob'
            if (options?.timeoutMs != null) {
                request.timeout = options.timeoutMs
            }
            request.open('GET', encodeURI(normalizeSharedFilePath(path)), true)
            request.send()
        })
    }
}

export function normalizeSharedFilePath(path: string): string {
    return /^[a-z]+:\/\//i.test(path) ? path : `file://${path}`
}
