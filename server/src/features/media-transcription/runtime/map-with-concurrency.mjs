export async function mapWithConcurrency(items, concurrency, mapper) {
    const results = Array.from({ length: items.length })
    let nextIndex = 0
    let failed = false
    const workerCount = Math.max(
        1,
        Math.min(items.length, Number.isFinite(concurrency) ? concurrency : 1),
    )

    const workers = await Promise.allSettled(
        Array.from({ length: workerCount }, async () => {
            while (!failed && nextIndex < items.length) {
                const currentIndex = nextIndex
                nextIndex += 1
                try {
                    results[currentIndex] = await mapper(
                        items[currentIndex],
                        currentIndex,
                    )
                } catch (error) {
                    failed = true
                    throw error
                }
            }
        }),
    )
    const failure = workers.find((worker) => worker.status === 'rejected')
    if (failure) {
        throw failure.reason
    }

    return results
}
