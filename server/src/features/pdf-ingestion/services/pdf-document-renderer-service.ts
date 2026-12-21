import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { fork, type ChildProcess } from 'node:child_process'
import type {
    PdfDocumentRendererServiceInterface,
    PdfRenderedDocument,
    PdfRendererOperations,
    PdfRendererResponse,
    PdfRenderingSession,
} from '../types'

const RENDERER_REQUEST_TIMEOUT_MS = 120_000
const RENDERER_CLOSE_TIMEOUT_MS = 5_000

type PendingRequest = {
    resolve(value: unknown): void
    reject(error: Error): void
    timeout: ReturnType<typeof setTimeout>
}

// A temporary process is the technical session handle. MuPDF's WebAssembly
// heap cannot shrink; terminating this handle releases all renderer memory.
class PdfRendererProcessHandle implements PdfRenderingSession {
    private process?: ChildProcess
    private ready?: Promise<void>
    private exited?: Promise<void>
    private readonly requests = new Map<number, PendingRequest>()
    private nextRequestId = 0
    private failure?: Error
    private fail?: (error: Error) => void
    private readyTimeout?: ReturnType<typeof setTimeout>
    private destroyPromise?: Promise<void>

    constructor(
        private readonly config: {
            childProcessEntryPath: string
            logger: LoggerServiceInterface
        },
    ) {}

    private start(): void {
        if (this.process) return
        const child = fork(this.config.childProcessEntryPath, [], {
            execArgv: this.config.childProcessEntryPath.endsWith('.ts')
                ? ['--import', 'tsx']
                : [],
            serialization: 'advanced',
            stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
        })
        this.process = child
        let resolveReady!: () => void
        let rejectReady!: (error: Error) => void
        this.ready = new Promise<void>((resolve, reject) => {
            resolveReady = resolve
            rejectReady = reject
        })
        child.on('message', (message: PdfRendererResponse) => {
            if ('ready' in message) {
                clearTimeout(this.readyTimeout)
                resolveReady()
                return
            }
            const request = this.requests.get(message.id)
            if (!request) return
            this.requests.delete(message.id)
            clearTimeout(request.timeout)
            if (message.error) {
                request.reject(
                    Object.assign(
                        new Error(message.error.message),
                        message.error,
                    ),
                )
            } else {
                request.resolve(message.result)
            }
        })
        const fail = (error: Error): void => {
            this.failure ??= error
            clearTimeout(this.readyTimeout)
            rejectReady(error)
            for (const request of this.requests.values()) {
                clearTimeout(request.timeout)
                request.reject(error)
            }
            this.requests.clear()
        }
        this.fail = fail
        child.once('error', fail)
        this.exited = new Promise<void>((resolve) => {
            child.once('close', (code, signal) => {
                fail(
                    new Error(
                        `PDF renderer exited (code=${code}, signal=${signal})`,
                    ),
                )
                resolve()
            })
        })
        this.readyTimeout = setTimeout(() => {
            fail(new Error('PDF renderer startup timed out'))
            child.kill('SIGKILL')
        }, RENDERER_REQUEST_TIMEOUT_MS)
    }

    async openDocument(sourceBytes: Uint8Array): Promise<PdfRenderedDocument> {
        const { documentId, ...metadata } = await this.request('open', {
            sourceBytes,
        })
        let destroyPromise: Promise<void> | undefined
        return {
            ...metadata,
            renderCover: () => this.request('renderCover', { documentId }),
            renderPage: (pageNumber, includeExtractedImages) =>
                this.request('renderPage', {
                    documentId,
                    pageNumber,
                    includeExtractedImages,
                }),
            extractPageImages: (pageNumber) =>
                this.request('extractPageImages', { documentId, pageNumber }),
            destroy: () => {
                destroyPromise ??= this.request(
                    'closeDocument',
                    { documentId },
                    RENDERER_CLOSE_TIMEOUT_MS,
                )
                return destroyPromise
            },
        }
    }

    private async request<Operation extends keyof PdfRendererOperations>(
        operation: Operation,
        payload: PdfRendererOperations[Operation]['payload'],
        timeoutMs = RENDERER_REQUEST_TIMEOUT_MS,
    ): Promise<PdfRendererOperations[Operation]['result']> {
        if (this.destroyPromise && operation !== 'close') {
            throw new Error('PDF renderer session is closed')
        }
        this.start()
        await this.ready
        if (this.failure) throw this.failure
        const child = this.process
        if (!child) throw new Error('PDF renderer process did not start')
        const id = ++this.nextRequestId
        const result = await new Promise<unknown>((resolve, reject) => {
            const timeout = setTimeout(() => {
                this.fail?.(new Error(`PDF renderer ${operation} timed out`))
                child.kill('SIGKILL')
            }, timeoutMs)
            this.requests.set(id, { resolve, reject, timeout })
            child.send({ id, operation, payload }, (error) => {
                if (!error) return
                this.requests.delete(id)
                clearTimeout(timeout)
                reject(error)
            })
        })
        // The child uses the same operation/result protocol. The pending ID
        // establishes which result type belongs to this response.
        return result as PdfRendererOperations[Operation]['result']
    }

    destroy(): Promise<void> {
        this.destroyPromise ??= (async () => {
            if (!this.process) return
            try {
                if (!this.failure) {
                    await this.request(
                        'close',
                        undefined,
                        RENDERER_CLOSE_TIMEOUT_MS,
                    )
                }
            } catch (error) {
                this.config.logger.warn(
                    '[pdf-ingestion-runner] PDF renderer cleanup failed; terminating process',
                    { error },
                )
            } finally {
                this.process.kill('SIGKILL')
                await this.exited
            }
        })()
        return this.destroyPromise
    }
}

export class PdfDocumentRendererService implements PdfDocumentRendererServiceInterface {
    constructor(
        private readonly config: {
            childProcessEntryPath: string
            logger: LoggerServiceInterface
        },
    ) {}

    createSession(): PdfRenderingSession {
        return new PdfRendererProcessHandle(this.config)
    }

    async openDocument(
        sourceBytes: Uint8Array,
        session?: PdfRenderingSession,
    ): Promise<PdfRenderedDocument> {
        if (session) return session.openDocument(sourceBytes)
        const ownedSession = this.createSession()
        try {
            const document = await ownedSession.openDocument(sourceBytes)
            document.destroy = () => ownedSession.destroy()
            return document
        } catch (error) {
            await ownedSession.destroy()
            throw error
        }
    }
}
