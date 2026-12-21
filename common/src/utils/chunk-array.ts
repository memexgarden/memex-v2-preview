export function chunkArray<T>(array: T[], chunkSize: number): T[][] {
    if (!Number.isInteger(chunkSize) || chunkSize <= 0) {
        throw new Error('Chunk size must be a positive integer')
    }

    const chunks: T[][] = []
    for (let i = 0; i < array.length; i += chunkSize) {
        chunks.push(array.slice(i, i + chunkSize))
    }
    return chunks
}
