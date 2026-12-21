import type { BrowserFileServiceInterface } from '../services/browser-file'

export async function blobToBase64(
    blob: Blob,
    browserFileService: Pick<BrowserFileServiceInterface, 'readBlobAsDataUrl'>,
): Promise<string> {
    const dataUrl = await browserFileService.readBlobAsDataUrl(blob)
    return dataUrl.split(',')[1]
}

export function bytesToBase64(bytes: Uint8Array): string {
    let binary = ''
    const chunkSize = 0x8000
    for (let offset = 0; offset < bytes.length; offset += chunkSize) {
        binary += String.fromCharCode(
            ...bytes.subarray(offset, offset + chunkSize),
        )
    }
    return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
    const standardBase64 = base64
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')

    const binary = atob(standardBase64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return bytes
}

export function base64ToBlob(
    base64: string,
    mimeType = 'application/pdf',
): Blob {
    // Convert base64url to standard base64 if needed
    // base64url uses '-' and '_' instead of '+' and '/', and no padding
    const standardBase64 = base64
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')

    const bytes = base64ToBytes(standardBase64)
    return new Blob([bytes.buffer.slice(0) as ArrayBuffer], {
        type: mimeType,
    })
}
