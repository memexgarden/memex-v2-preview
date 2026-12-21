export function decodePdfBase64(pdfBase64: string): Uint8Array {
    const normalized = pdfBase64.trim()
    if (!normalized) {
        throw new Error('"pdfBase64" cannot be empty when provided')
    }

    return Uint8Array.from(atob(normalized), (char) => char.charCodeAt(0))
}
