export const DEFAULT_IN_FILTER_BATCH_SIZE = 50

export async function fetchWithInFilter<T>(params: {
    ids: string[]
    batchSize?: number
    fetchByIds: (batchIds: string[]) => Promise<T[]>
}): Promise<T[]> {
    const ids = [
        ...new Set(
            params.ids.filter((id) => typeof id === 'string' && id.length > 0),
        ),
    ]
    if (ids.length === 0) {
        return []
    }

    const batchSize = params.batchSize ?? DEFAULT_IN_FILTER_BATCH_SIZE
    const rows: T[] = []

    for (let index = 0; index < ids.length; index += batchSize) {
        const batch = ids.slice(index, index + batchSize)
        const batchRows = await params.fetchByIds(batch)
        rows.push(...batchRows)
    }

    return rows
}
