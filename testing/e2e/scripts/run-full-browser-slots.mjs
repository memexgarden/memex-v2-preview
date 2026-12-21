export function createBrowserSlotPool(maxBrowsers) {
    let browsersInUse = 0
    const waiting = []

    async function withBrowsers(count, fn) {
        // A job larger than the cap still runs, alone among browser jobs.
        // oxlint-disable-next-line eslint/no-unmodified-loop-condition -- browsersInUse is decremented asynchronously when other jobs finish
        while (browsersInUse > 0 && browsersInUse + count > maxBrowsers) {
            await new Promise((resolve) => waiting.push(resolve))
        }
        browsersInUse += count
        try {
            return await fn()
        } finally {
            browsersInUse -= count
            for (const resolve of waiting.splice(0)) resolve()
        }
    }

    return {
        withBrowsers,
        getBrowsersInUse: () => browsersInUse,
    }
}
