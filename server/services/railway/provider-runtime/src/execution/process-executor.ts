import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'

export interface ProcessLaunchSpec {
    command: string
    args: string[]
    cwd: string
    env: Record<string, string>
    /** Injected only at process launch, never exposed in the launch manifest. */
    secretEnv?: Record<string, string>
    initialMessages?: unknown[]
    signal?: AbortSignal
}

export interface RuntimeOutputLine {
    channel: 'stdout' | 'stderr'
    line: string
}

export interface RuntimeProcessExit {
    code: number | null
    signal: NodeJS.Signals | null
    timedOut?: boolean
}

export interface RuntimeProcessHandle {
    readonly pid?: number
    readonly output: AsyncIterable<RuntimeOutputLine>
    write(message: unknown): void
    writeInput(value: string): void
    cancel(): void
    wait(): Promise<RuntimeProcessExit>
}

export interface ProcessExecutor {
    start(spec: ProcessLaunchSpec): Promise<RuntimeProcessHandle>
}

class AsyncLineQueue implements AsyncIterable<RuntimeOutputLine> {
    private readonly values: RuntimeOutputLine[] = []
    private readonly waiters: Array<
        (value: IteratorResult<RuntimeOutputLine>) => void
    > = []
    private closed = false

    push(value: RuntimeOutputLine): void {
        const waiter = this.waiters.shift()
        if (waiter) waiter({ value, done: false })
        else this.values.push(value)
    }

    close(): void {
        this.closed = true
        for (const waiter of this.waiters.splice(0)) {
            waiter({ value: undefined, done: true })
        }
    }

    [Symbol.asyncIterator](): AsyncIterator<RuntimeOutputLine> {
        return {
            next: () => {
                const value = this.values.shift()
                if (value) return Promise.resolve({ value, done: false })
                if (this.closed) {
                    return Promise.resolve({ value: undefined, done: true })
                }
                return new Promise((resolve) => this.waiters.push(resolve))
            },
        }
    }
}

class NodeRuntimeProcessHandle implements RuntimeProcessHandle {
    readonly output: AsyncIterable<RuntimeOutputLine>
    private readonly queue: AsyncLineQueue
    private readonly exit: Promise<{
        code: number | null
        signal: NodeJS.Signals | null
    }>
    private forceKillTimer?: NodeJS.Timeout

    constructor(private readonly child: ChildProcessWithoutNullStreams) {
        this.queue = new AsyncLineQueue()
        this.output = this.queue
        this.exit = new Promise((resolve, reject) => {
            let stdinError: Error | undefined
            child.stdin.on('error', (error: Error) => {
                stdinError ??= error
            })
            child.once('error', reject)
            child.once('exit', () => {
                // The wrapper may exit before native descendants close their
                // pipes. Reap the remaining group even on a successful exit.
                try {
                    this.signalProcessTree('SIGKILL')
                } catch (error) {
                    reject(error)
                }
            })
            child.once('close', (code, signal) => {
                if (stdinError) reject(stdinError)
                else resolve({ code, signal })
            })
        })
        void this.exit.catch(() => undefined)
        for (const [channel, stream] of [
            ['stdout', child.stdout],
            ['stderr', child.stderr],
        ] as const) {
            const reader = createInterface({ input: stream })
            reader.on('line', (line) => this.queue.push({ channel, line }))
        }
        const closeOutput = () => {
            if (this.forceKillTimer) clearTimeout(this.forceKillTimer)
            this.queue.close()
        }
        child.once('error', closeOutput)
        child.once('close', closeOutput)
    }

    get pid(): number | undefined {
        return this.child.pid
    }

    write(message: unknown): void {
        if (!this.child.stdin.writable)
            throw new Error('Runtime stdin is closed')
        this.child.stdin.write(`${JSON.stringify(message)}\n`)
    }

    writeInput(value: string): void {
        if (!this.child.stdin.writable)
            throw new Error('Runtime stdin is closed')
        this.child.stdin.write(`${value}\n`)
    }

    cancel(): void {
        if (this.forceKillTimer) return
        if (!this.signalProcessTree('SIGTERM')) return
        this.forceKillTimer = setTimeout(() => {
            try {
                this.signalProcessTree('SIGKILL')
            } catch (error) {
                console.error('Provider process-tree cleanup failed', {
                    pid: this.child.pid,
                    error:
                        error instanceof Error ? error.message : String(error),
                })
            }
        }, 5_000)
        this.forceKillTimer.unref()
    }

    private signalProcessTree(signal: NodeJS.Signals): boolean {
        const pid = this.child.pid
        if (!pid) return false
        if (process.platform === 'win32') {
            // Production runs on Linux; Windows does not support POSIX groups.
            return this.child.kill(signal)
        }
        try {
            process.kill(-pid, signal)
            return true
        } catch (error) {
            if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false
            throw error
        }
    }

    wait(): Promise<RuntimeProcessExit> {
        return this.exit
    }
}

export class NodeProcessExecutor implements ProcessExecutor {
    private readonly active = new Set<RuntimeProcessHandle>()
    private stopping = false

    constructor(private readonly inheritedEnvironment: NodeJS.ProcessEnv) {}

    hasActiveProcesses(): boolean {
        return this.active.size > 0
    }

    async shutdown(): Promise<void> {
        this.stopping = true
        for (const handle of this.active) handle.cancel()
        await Promise.allSettled(
            [...this.active].map((handle) => handle.wait()),
        )
    }

    async start(spec: ProcessLaunchSpec): Promise<RuntimeProcessHandle> {
        if (this.stopping) throw new Error('Provider runtime is shutting down')
        spec.signal?.throwIfAborted()
        const child = spawn(spec.command, spec.args, {
            cwd: spec.cwd,
            env: {
                ...this.inheritedEnvironment,
                ...spec.env,
                ...spec.secretEnv,
            },
            stdio: ['pipe', 'pipe', 'pipe'],
            // Keep the group attached to this handle, not our server's group.
            detached: process.platform !== 'win32',
        })
        const handle = new NodeRuntimeProcessHandle(child)
        this.active.add(handle)
        const abort = () => handle.cancel()
        spec.signal?.addEventListener('abort', abort, { once: true })
        if (spec.signal?.aborted) handle.cancel()
        void handle
            .wait()
            .catch(() => undefined)
            .finally(() => {
                this.active.delete(handle)
                spec.signal?.removeEventListener('abort', abort)
            })
        try {
            await new Promise<void>((resolve, reject) => {
                child.once('spawn', resolve)
                child.once('error', reject)
            })
            spec.signal?.throwIfAborted()
            for (const message of spec.initialMessages ?? [])
                handle.write(message)
            return handle
        } catch (error) {
            handle.cancel()
            await handle.wait().catch(() => undefined)
            throw error
        }
    }
}
