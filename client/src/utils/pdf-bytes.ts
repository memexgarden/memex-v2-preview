export function decodePdfBase64(pdfBase64: string): Uint8Array {
    const normalized = pdfBase64.trim()
    if (!normalized) {
        throw new Error('Fetched PDF bytes are empty')
    }
    return Uint8Array.from(atob(normalized), (char) => char.charCodeAt(0))
}
