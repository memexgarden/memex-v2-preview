export function base64ToDataUrl(base64: string, mimeType: string): string {
    return `data:${mimeType};base64,${base64}`
}

export function arrayBufferToBase64(buffer: ArrayBuffer | Uint8Array): string {
    const bytes = new Uint8Array(buffer)
    const len = bytes.byteLength
    const chunkSize = 8192
    let binary = ''
    for (let i = 0; i < len; i += chunkSize) {
        const chunk = bytes.slice(i, i + chunkSize)
        binary += String.fromCharCode(...chunk)
    }
    return btoa(binary)
}

export function base64ToBytes(base64: string): Uint8Array {
    const normalized = base64
        .replace(/-/g, '+')
        .replace(/_/g, '/')
        .padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const binary = atob(normalized)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return bytes
}

export function bytesToDataUrl(bytes: Uint8Array, mimeType: string): string {
    const base64 = arrayBufferToBase64(bytes)
    return base64ToDataUrl(base64, mimeType)
}

export function dataUrlToBase64(
    dataUrl: string,
): { base64: string; mimeType: string } | null {
    const matches = dataUrl.match(/^data:([^;]+);base64,(.+)$/)
    if (!matches) {
        return null
    }
    return {
        mimeType: matches[1],
        base64: matches[2],
    }
}
