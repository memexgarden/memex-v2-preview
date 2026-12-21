export function isKindleClippingsDropFile(file: File): boolean {
    const normalizedName = file.name.toLowerCase()
    return (
        normalizedName.endsWith('.txt') && normalizedName.includes('clippings')
    )
}
