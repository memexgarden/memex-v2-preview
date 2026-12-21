import type {
    LibraryInvalidationServiceInterface,
    LibraryInvalidationSession,
} from '../services/types'
import type { BackendServicesModules } from '../../../services/types'
import type { SearchStorage } from '../storage/search-storage'

export type LibraryInvalidation =
    | { kind: 'library'; userId: string; version: number }
    | { kind: 'tags'; userId: string; contentId?: string }
    | { kind: 'view_access'; viewId: string; userId?: string }

export type ListenerStatus =
    | 'unconfigured'
    | 'connecting'
    | 'connected'
    | 'disconnected'

export type InvalidationSubscriber = {
    // Both callbacks must complete their cache changes synchronously.
    onInvalidation(event: LibraryInvalidation): void
    onDisconnectFlush(): void
}

type Reporter = Pick<
    BackendServicesModules['backendSentry'],
    'captureException'
>
type Connection = { session?: LibraryInvalidationSession }

function parseNotification(payload?: string): LibraryInvalidation {
    const value: unknown = JSON.parse(payload ?? '')
    if (value && typeof value === 'object' && 'kind' in value) {
        const userId = 'userId' in value ? value.userId : undefined
        if (
            value.kind === 'library' &&
            typeof userId === 'string' &&
            'version' in value &&
            typeof value.version === 'number' &&
            Number.isSafeInteger(value.version)
        ) {
            return { kind: 'library', userId, version: value.version }
        }
        if (value.kind === 'tags' && typeof userId === 'string') {
            if (!('contentId' in value)) return { kind: 'tags', userId }
            if (typeof value.contentId === 'string')
                return { kind: 'tags', userId, contentId: value.contentId }
        }
        if (
            value.kind === 'view_access' &&
            'viewId' in value &&
            typeof value.viewId === 'string'
        ) {
            if (userId === undefined)
                return { kind: 'view_access', viewId: value.viewId }
            if (typeof userId === 'string')
                return { kind: 'view_access', viewId: value.viewId, userId }
        }
    }
    throw new Error('Invalid search invalidation notification')
}

const LISTENER_IDLE_SLEEP_TIMEOUT_MS = 30_000

export class LibraryInvalidationListener {
    readonly configured: boolean
    private state: ListenerStatus
    private readonly subscribers = new Set<InvalidationSubscriber>()
    private connection?: Connection
    private closing: Promise<void> = Promise.resolve()
    private retry?: ReturnType<typeof setTimeout>
    private probe?: ReturnType<typeof setInterval>
    private idleTimer?: ReturnType<typeof setTimeout>
    private backoffMs = 1000
    private stopped = false

    constructor(
        private readonly deps: {
            sentry: Reporter
            idleSleepEnabled: boolean
            service: LibraryInvalidationServiceInterface | null
            search: Pick<
                SearchStorage,
                | 'libraryInvalidationTriggersReady'
                | 'probeLibraryInvalidationConnection'
            >
        },
    ) {
        this.configured = deps.service != null
        this.state = this.configured ? 'disconnected' : 'unconfigured'
    }

    get status(): ListenerStatus {
        return this.state
    }

    isHealthy(): boolean {
        if (this.state === 'connected') {
            this.armIdleTimer()
            return true
        }
        return false
    }

    private armIdleTimer(): void {
        if (this.idleTimer) {
            clearTimeout(this.idleTimer)
            this.idleTimer = undefined
        }
        if (this.stopped || !this.deps.idleSleepEnabled) return
        this.idleTimer = setTimeout(() => {
            this.idleTimer = undefined
            this.releaseIdle()
        }, LISTENER_IDLE_SLEEP_TIMEOUT_MS)
        this.idleTimer.unref?.()
    }

    private releaseIdle(): void {
        if (this.stopped) return
        if (this.retry) {
            clearTimeout(this.retry)
            this.retry = undefined
        }
        if (!this.connection && this.state !== 'connected') return
        this.state = this.configured ? 'disconnected' : 'unconfigured'
        this.closeConnection()
        this.flush()
    }

    private startConnection(): void {
        const { service } = this.deps
        if (!service || this.stopped || this.connection || this.retry) return
        const connection: Connection = {}
        this.connection = connection
        this.state = 'connecting'
        void this.connect(connection, service).catch((error) =>
            this.disconnect(connection, error),
        )
    }

    ensureStarted(): void {
        if (!this.configured || this.stopped) return
        this.armIdleTimer()
        this.startConnection()
    }

    subscribe(subscriber: InvalidationSubscriber): () => void {
        if (this.stopped)
            throw new Error('Library invalidation listener has shut down')
        this.subscribers.add(subscriber)
        this.ensureStarted()
        return () => this.subscribers.delete(subscriber)
    }

    private captureBackendSentryException(error: unknown, phase: string): void {
        this.deps.sentry.captureException(error, {
            context: `search:library-invalidation:${phase}`,
        })
    }

    private flush(): boolean {
        let success = true
        for (const subscriber of Array.from(this.subscribers)) {
            try {
                subscriber.onDisconnectFlush()
            } catch (error) {
                success = false
                this.captureBackendSentryException(error, 'flush')
            }
        }
        return success
    }

    private async connect(
        connection: Connection,
        service: LibraryInvalidationServiceInterface,
    ): Promise<void> {
        await this.closing
        if (this.connection !== connection) return
        const session = await service.createSession()
        if (this.connection !== connection) return
        connection.session = session
        session.observe({
            onError: (error) => this.disconnect(connection, error),
            onEnd: () =>
                this.disconnect(
                    connection,
                    new Error('Postgres LISTEN connection ended'),
                ),
            onNotification: (payload) => {
                if (this.connection !== connection) return
                try {
                    const event = parseNotification(payload)
                    for (const subscriber of Array.from(this.subscribers))
                        subscriber.onInvalidation(event)
                } catch (error) {
                    // A bad payload or failed subscriber leaves cache contents unknown.
                    this.disconnect(connection, error)
                }
            },
        })

        await session.connect()
        if (this.connection !== connection) return
        await session.listen()
        if (this.connection !== connection) return
        const triggersReady =
            await this.deps.search.libraryInvalidationTriggersReady(
                session.query,
            )
        if (this.connection !== connection) return
        if (!triggersReady)
            throw new Error(
                'Search invalidation triggers are missing or disabled',
            )
        if (!this.flush())
            throw new Error('Failed to flush caches after LISTEN')
        if (this.connection !== connection) return
        this.state = 'connected'
        this.backoffMs = 1000
        this.probe = setInterval(() => {
            void this.deps.search
                .probeLibraryInvalidationConnection(session.query)
                .catch((error) => this.disconnect(connection, error))
        }, 30_000)
        this.probe.unref?.()
    }

    private closeConnection(): void {
        const session = this.connection?.session
        this.connection = undefined
        if (this.probe) clearInterval(this.probe)
        this.probe = undefined
        if (session) {
            this.closing = session
                .close()
                .catch((error) =>
                    this.captureBackendSentryException(error, 'close'),
                )
        }
    }

    private disconnect(connection: Connection, error: unknown): void {
        if (this.connection !== connection) return
        this.state = 'disconnected'
        this.closeConnection()
        this.retry = setTimeout(() => {
            this.retry = undefined
            this.startConnection()
        }, this.backoffMs)
        this.retry.unref?.()
        this.backoffMs = Math.min(60_000, this.backoffMs * 2)
        this.flush()
        this.captureBackendSentryException(error, 'disconnect')
    }

    async shutdown(): Promise<void> {
        if (!this.stopped) {
            this.stopped = true
            this.state = this.configured ? 'disconnected' : 'unconfigured'
            if (this.idleTimer) clearTimeout(this.idleTimer)
            this.idleTimer = undefined
            if (this.retry) clearTimeout(this.retry)
            this.retry = undefined
            this.closeConnection()
            this.flush()
            this.subscribers.clear()
        }
        await this.closing
    }
}
