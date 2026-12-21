export function isSvgDocument(bytes: Uint8Array): boolean {
    const preview = new TextDecoder()
        .decode(bytes.subarray(0, 2048))
        .trimStart()
        .toLowerCase()
    return (
        preview.startsWith('<svg') ||
        (preview.startsWith('<?xml') && preview.includes('<svg'))
    )
}
