export interface OffscreenDocumentServiceInterface {
    isSupported(): boolean
    getRuntimeUrl(path: string): string
    getOffscreenDocumentUrls(): Promise<string[]>
    createDocument(path: string): Promise<void>
}
