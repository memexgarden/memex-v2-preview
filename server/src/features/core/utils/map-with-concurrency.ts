export async function mapWithConcurrency<T, R>(params: {
    items: T[]
    concurrency: number
    mapper: (item: T, index: number) => Promise<R>
}): Promise<R[]> {
    const results = Array.from<R>({ length: params.items.length })
    let nextIndex = 0

    const worker = async () => {
        while (nextIndex < params.items.length) {
            const currentIndex = nextIndex
            nextIndex += 1
            results[currentIndex] = await params.mapper(
                params.items[currentIndex],
                currentIndex,
            )
        }
    }

    await Promise.all(
        Array.from(
            {
                length: Math.max(
                    1,
                    Math.min(params.concurrency, params.items.length),
                ),
            },
            () => worker(),
        ),
    )

    return results
}
