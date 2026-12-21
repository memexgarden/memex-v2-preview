export async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results = Array.from<R>({ length: items.length })
    let nextIndex = 0
    const workerCount = Math.min(Math.max(1, concurrency), items.length)

    const workers = Array.from({ length: workerCount }, async () => {
        while (nextIndex < items.length) {
            const index = nextIndex
            nextIndex += 1
            results[index] = await mapper(items[index]!, index)
        }
    })

    await Promise.all(workers)
    return results
}
