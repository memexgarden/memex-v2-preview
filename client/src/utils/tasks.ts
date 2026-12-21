export class TaskQueue {
    private queue = Promise.resolve()

    async run<T>(task: () => Promise<T>): Promise<T> {
        let resolver: (value: T) => void
        let rejecter: (error: unknown) => void
        const result = new Promise<T>((resolve, reject) => {
            resolver = resolve
            rejecter = reject
        })

        this.queue = this.queue.then(async () => {
            try {
                const value = await task()
                resolver(value)
            } catch (error) {
                rejecter(error)
            }
        })

        return result
    }
}
