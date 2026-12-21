import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type { Services } from '~/services/types'
import {
    canonicalMobileBackendOrigin,
    nativeAuthIssuerMatchesBackend,
} from '~/utils/backend-origin'
import { getJwtIssuer, getJwtSubject } from '~/utils/jwt'
import type { QueuedLinkSave } from '../storage/save-queue'
import type { WelcomeStorageInterface } from '../storage/welcome-storage'

export interface LinkSaveQueueSnapshot {
    items: QueuedLinkSave[]
    error: string | null
}

function sameQueueItems(left: QueuedLinkSave[], right: QueuedLinkSave[]) {
    return (
        left === right ||
        (left.length === right.length &&
            left.every((item, index) => item === right[index]))
    )
}

type QueueEvent =
    | { type: 'changed' }
    | { type: 'sent'; id: string; processingRequestId: string }

interface QueueAuth {
    getSession(): AuthSessionPayload | null
    acceptRefresh(
        previous: AuthSessionPayload,
        refreshed: AuthSessionPayload,
    ): boolean
}

export interface LinkSaveQueueRemoteInterface {
    enqueue(params: { id: string; url: string }): Promise<void>
    retry(id: string): Promise<void>
    resume(): void
    configureAuth(auth: QueueAuth | null): void
    getSnapshot(): LinkSaveQueueSnapshot
    subscribe(listener: (event: QueueEvent) => void): () => void
}

export class LinkSaveQueueBackground {
    readonly remoteInterface: LinkSaveQueueRemoteInterface = {
        enqueue: this.enqueue.bind(this),
        retry: this.retry.bind(this),
        resume: this.resume.bind(this),
        configureAuth: (auth) => {
            this.auth = auth
            if (auth) {
                this.resolveAuthConnection?.()
                this.authConnectionPromise = null
                this.resolveAuthConnection = null
            }
        },
        getSnapshot: this.getSnapshot.bind(this),
        subscribe: (listener) => {
            this.listeners.add(listener)
            return () => this.listeners.delete(listener)
        },
    }

    private items: QueuedLinkSave[] = []
    private snapshot: LinkSaveQueueSnapshot = { items: [], error: null }
    private lastNotifiedSnapshot = this.snapshot
    private snapshotSource = this.items
    private snapshotUserId: string | null = null
    private loaded = false
    private writes: Promise<void> = Promise.resolve()
    private running = false
    private auth: QueueAuth | null = null
    private authConnectionPromise: Promise<void> | null = null
    private resolveAuthConnection: (() => void) | null = null
    private error: string | null = null
    private listeners = new Set<(event: QueueEvent) => void>()
    private readonly apiUrl: string

    constructor(
        private readonly storage: Pick<
            WelcomeStorageInterface,
            'readLinkSaveQueue' | 'writeLinkSaveQueue'
        >,
        private readonly services: Pick<
            Services,
            | 'welcomeCloud'
            | 'nativeOAuth'
            | 'nativeRuntime'
            | 'appLifecycle'
            | 'errorHandling'
        >,
    ) {
        this.apiUrl = canonicalMobileBackendOrigin(
            services.nativeRuntime.getNativeMobileApiUrl(),
        )
        services.appLifecycle.subscribeWhenActive(() => this.resume())
    }

    private emit(event: QueueEvent) {
        for (const listener of this.listeners) listener(event)
    }

    private get userId() {
        const session = this.session
        return session ? getJwtSubject(session.accessToken) : null
    }

    private owns(item: QueuedLinkSave, userId = this.userId) {
        return (
            item.userId === userId &&
            canonicalMobileBackendOrigin(item.apiUrl) === this.apiUrl
        )
    }

    getSnapshot(): LinkSaveQueueSnapshot {
        const userId = this.items.length ? this.userId : null
        let items = this.snapshot.items
        if (
            this.items !== this.snapshotSource ||
            userId !== this.snapshotUserId
        ) {
            const visible = this.items.filter((item) => this.owns(item, userId))
            if (!sameQueueItems(items, visible)) items = visible
            this.snapshotSource = this.items
            this.snapshotUserId = userId
        }
        if (
            items !== this.snapshot.items ||
            this.error !== this.snapshot.error
        ) {
            this.snapshot = { items, error: this.error }
        }
        return this.snapshot
    }

    private notifyIfChanged() {
        const snapshot = this.getSnapshot()
        if (snapshot === this.lastNotifiedSnapshot) return
        this.lastNotifiedSnapshot = snapshot
        this.emit({ type: 'changed' })
    }

    private get session() {
        const session = this.auth?.getSession()
        return session && this.matchesBackend(session) ? session : null
    }

    private matchesBackend(session: AuthSessionPayload) {
        return nativeAuthIssuerMatchesBackend(
            getJwtIssuer(session.accessToken),
            this.apiUrl,
        )
    }

    private async waitForAuthConnection() {
        while (!this.auth) {
            this.authConnectionPromise ??= new Promise<void>((resolve) => {
                this.resolveAuthConnection = resolve
            })
            await this.authConnectionPromise
        }
    }

    // Serialize disk mutations, never the network request. A new share can be
    // persisted immediately even while an older link is being sent.
    private update(change: (items: QueuedLinkSave[]) => QueuedLinkSave[]) {
        const operation = this.writes.then(async () => {
            if (!this.loaded) {
                this.items = await this.storage.readLinkSaveQueue()
                this.loaded = true
            }
            const next = change(this.items)
            if (!sameQueueItems(this.items, next)) {
                await this.storage.writeLinkSaveQueue(next)
                this.items = next
            }
            this.error = null
            this.notifyIfChanged()
        })
        this.writes = operation.catch((error) => {
            this.error = `Could not update saved links on this device: ${error instanceof Error ? error.message : String(error)}`
            this.services.errorHandling.captureError(error, {
                context: 'mobile-link-save-queue:storage',
                errorClass: 'red',
            })
            this.notifyIfChanged()
        })
        return operation
    }

    async enqueue(params: { id: string; url: string }) {
        // A cold-start share can arrive before the shared-session provider connects.
        await this.waitForAuthConnection()
        const userId = this.userId
        if (!userId) throw new Error('Sign in before saving this link.')
        await this.update((items) =>
            items.some((item) => item.id === params.id)
                ? items
                : [
                      ...items,
                      {
                          ...params,
                          userId,
                          apiUrl: this.apiUrl,
                          createdAt: Date.now(),
                          status: 'pending',
                      },
                  ],
        )
        this.resume()
    }

    async retry(id: string) {
        await this.update((items) =>
            items.map((item) =>
                item.id === id && this.owns(item) && item.status === 'failed'
                    ? { ...item, status: 'pending' }
                    : item,
            ),
        )
        this.resume()
    }

    resume() {
        // A session change can hide or reveal items without a disk mutation.
        this.notifyIfChanged()
        void this.drain().catch(() => {
            // update() exposes storage failures without dropping queued items.
        })
    }

    private async drain() {
        if (this.running || !this.session) return
        this.running = true
        try {
            await this.update((items) =>
                items.map((item) =>
                    this.owns(item) && item.status === 'sending'
                        ? { ...item, status: 'pending' }
                        : item,
                ),
            )
            while (this.session) {
                const item = this.items.find(
                    (entry) => this.owns(entry) && entry.status === 'pending',
                )
                if (!item) break
                await this.update((items) =>
                    items.map((entry) =>
                        entry.id === item.id
                            ? { ...entry, status: 'sending' }
                            : entry,
                    ),
                )
                let session: AuthSessionPayload | null = this.session
                try {
                    if (!session || !this.owns(item)) {
                        await this.update((items) =>
                            items.map((entry) =>
                                entry.id === item.id
                                    ? { ...entry, status: 'pending' }
                                    : entry,
                            ),
                        )
                        continue
                    }
                    if (
                        !session.expiresAt ||
                        session.expiresAt * 1000 <= Date.now() + 60_000
                    ) {
                        const refreshed = await this.refreshSession(session)
                        if (this.session !== session) {
                            await this.update((items) =>
                                items.map((entry) =>
                                    entry.id === item.id
                                        ? { ...entry, status: 'pending' }
                                        : entry,
                                ),
                            )
                            continue
                        }
                        if (
                            getJwtSubject(refreshed.accessToken) !==
                                item.userId ||
                            !this.matchesBackend(refreshed)
                        ) {
                            throw new Error(
                                'Your sign-in changed. Sign in to the account that saved this link, then retry.',
                            )
                        }
                        if (!this.auth?.acceptRefresh(session, refreshed)) {
                            await this.update((items) =>
                                items.map((entry) =>
                                    entry.id === item.id
                                        ? { ...entry, status: 'pending' }
                                        : entry,
                                ),
                            )
                            continue
                        }
                        session = refreshed
                    }
                    const receipt =
                        await this.services.welcomeCloud.saveContentEntity({
                            url: item.url,
                            authSession: session,
                            functionsUrl:
                                this.services.nativeRuntime.getNativeMobileFunctionsUrl(),
                            publishableKey:
                                this.services.nativeRuntime.getNativeMobilePublishableKey(),
                            timeoutMs: 30_000,
                        })
                    await this.update((items) =>
                        items.filter((entry) => entry.id !== item.id),
                    )
                    this.emit({
                        type: 'sent',
                        id: item.id,
                        processingRequestId: receipt.processingRequestId,
                    })
                } catch (error) {
                    this.services.errorHandling.captureError(error, {
                        context: 'mobile-link-save-queue:send',
                        errorClass: 'yellow',
                    })
                    await this.update((items) =>
                        items.map((entry) =>
                            entry.id === item.id
                                ? {
                                      ...entry,
                                      status: 'failed',
                                      error:
                                          error instanceof Error
                                              ? error.message
                                              : String(error),
                                  }
                                : entry,
                        ),
                    )
                }
            }
        } finally {
            this.running = false
        }
    }

    private async refreshSession(session: AuthSessionPayload) {
        let timeout: ReturnType<typeof setTimeout> | undefined
        try {
            return await Promise.race([
                this.services.nativeOAuth.refreshAuthSession(session),
                new Promise<never>((_, reject) => {
                    timeout = setTimeout(
                        () =>
                            reject(
                                new Error(
                                    'Sign-in verification timed out. Your link is kept on this device. Retry when you have a connection.',
                                ),
                            ),
                        30_000,
                    )
                }),
            ])
        } finally {
            if (timeout) clearTimeout(timeout)
        }
    }
}
