import type { CommonClientServiceDeps } from '@/services/types'
import { isRealtimeEnabled } from '@/setup/api-url'
import { getRealtimeSession, loadRealtime } from '@/setup/realtime-subscription'
import type { RealtimeChannel } from '@supabase/realtime-js'
import type { CommonDataClient } from '@app/common/storage/database-client-types'

export type ContentProcessingStageStatus =
    | 'pending'
    | 'running'
    | 'completed'
    | 'failed'
    | 'skipped'

export type ContentProcessingOverallStatus =
    | 'queued'
    | 'running'
    | 'completed'
    | 'failed'

export type ContentProcessingRealtimeChange = {
    subscriptionId: string
    jobId: string
    contentEntityId: string | null
    fetchStatus: ContentProcessingStageStatus
    enrichmentStatus: ContentProcessingStageStatus
    indexingStatus: ContentProcessingStageStatus
    autoTaggingStatus: ContentProcessingStageStatus
    overallStatus: ContentProcessingOverallStatus
}

export type ContentProcessingRealtimeReady = {
    subscriptionId: string
    jobId: string
}

export type ContentProcessingRealtimeError = ContentProcessingRealtimeReady & {
    error: Error
}

export interface ContentProcessingRealtimeServiceInterface {
    subscribe(params: {
        subscriptionId: string
        jobId: string
        onReady(ready: ContentProcessingRealtimeReady): void
        onChange(change: ContentProcessingRealtimeChange): void
        onError(error: ContentProcessingRealtimeError): void
        /**
         * Called when the transcription server reports progress for the job.
         * Carries no data; read it with
         * `getContentProcessingTranscriptionProgress`.
         */
        onTranscriptionProgress?(update: ContentProcessingRealtimeReady): void
    }): void
    unsubscribe(subscriptionId: string): void
}

type RealtimeSubscription = Parameters<
    ContentProcessingRealtimeServiceInterface['subscribe']
>[0] & {
    channel?: RealtimeChannel
    retryId?: ReturnType<typeof globalThis.setTimeout>
}

const stageStatuses: ContentProcessingStageStatus[] = [
    'pending',
    'running',
    'completed',
    'failed',
    'skipped',
]
const overallStatuses: ContentProcessingOverallStatus[] = [
    'queued',
    'running',
    'completed',
    'failed',
]

function isStageStatus(value: unknown): value is ContentProcessingStageStatus {
    return stageStatuses.some((status) => status === value)
}

function isOverallStatus(
    value: unknown,
): value is ContentProcessingOverallStatus {
    return overallStatuses.some((status) => status === value)
}

function parseChange(
    payload: unknown,
    subscription: RealtimeSubscription,
): ContentProcessingRealtimeChange | null {
    if (!payload || typeof payload !== 'object') {
        return null
    }

    const data = (payload as { payload?: unknown }).payload
    if (!data || typeof data !== 'object') {
        return null
    }

    const record = data as Record<string, unknown>
    if (
        record.jobId !== subscription.jobId ||
        (record.contentEntityId !== null &&
            typeof record.contentEntityId !== 'string') ||
        !isStageStatus(record.fetchStatus) ||
        !isStageStatus(record.enrichmentStatus) ||
        !isStageStatus(record.indexingStatus) ||
        !isStageStatus(record.autoTaggingStatus) ||
        !isOverallStatus(record.overallStatus)
    ) {
        return null
    }

    return {
        subscriptionId: subscription.subscriptionId,
        jobId: subscription.jobId,
        contentEntityId: record.contentEntityId,
        fetchStatus: record.fetchStatus,
        enrichmentStatus: record.enrichmentStatus,
        indexingStatus: record.indexingStatus,
        autoTaggingStatus: record.autoTaggingStatus,
        overallStatus: record.overallStatus,
    }
}

export class ContentProcessingRealtimeService implements ContentProcessingRealtimeServiceInterface {
    private readonly subscriptions = new Map<string, RealtimeSubscription>()

    constructor(
        private readonly deps: CommonClientServiceDeps & {
            db: CommonDataClient
        },
    ) {}

    subscribe(
        params: Parameters<
            ContentProcessingRealtimeServiceInterface['subscribe']
        >[0],
    ): void {
        if (!isRealtimeEnabled()) return
        this.unsubscribe(params.subscriptionId)
        const subscription: RealtimeSubscription = { ...params }
        this.subscriptions.set(subscription.subscriptionId, subscription)
        void this.startSubscription(subscription)
    }

    unsubscribe(subscriptionId: string): void {
        const subscription = this.subscriptions.get(subscriptionId)
        if (!subscription) {
            return
        }

        this.subscriptions.delete(subscriptionId)
        if (subscription.retryId) {
            globalThis.clearTimeout(subscription.retryId)
        }
        if (subscription.channel) {
            void this.deps.db.removeChannel(subscription.channel)
        }
    }

    private isCurrent(subscription: RealtimeSubscription): boolean {
        return (
            this.subscriptions.get(subscription.subscriptionId) === subscription
        )
    }

    private scheduleRetry(subscription: RealtimeSubscription): void {
        if (!this.isCurrent(subscription) || subscription.retryId) {
            return
        }

        subscription.retryId = globalThis.setTimeout(() => {
            subscription.retryId = undefined
            if (this.isCurrent(subscription)) {
                void this.startSubscription(subscription)
            }
        }, 1_000)
    }

    private async startSubscription(
        subscription: RealtimeSubscription,
    ): Promise<void> {
        try {
            const realtime = await loadRealtime(this.deps.db)
            if (!this.isCurrent(subscription)) return
            const session = await getRealtimeSession(this.deps.db)
            if (!this.isCurrent(subscription)) return

            const accessToken = session?.access_token
            if (!accessToken) {
                throw new Error(
                    'No authenticated session available for Realtime subscription.',
                )
            }

            await realtime.setAuth(accessToken)
            if (!this.isCurrent(subscription) || subscription.channel) {
                return
            }

            const channel = realtime.channel(
                `content-processing-request:${subscription.jobId}`,
                { config: { private: true } },
            )
            channel.on(
                'broadcast',
                { event: 'processing_request_changed' },
                (payload) => {
                    if (
                        !this.isCurrent(subscription) ||
                        subscription.channel !== channel
                    ) {
                        return
                    }

                    const change = parseChange(payload, subscription)
                    if (change) {
                        subscription.onChange(change)
                    } else {
                        subscription.onError({
                            subscriptionId: subscription.subscriptionId,
                            jobId: subscription.jobId,
                            error: new Error(
                                'Invalid content processing Realtime update.',
                            ),
                        })
                    }
                },
            )

            channel.on(
                'broadcast',
                { event: 'transcription_progress_changed' },
                () => {
                    if (
                        !this.isCurrent(subscription) ||
                        subscription.channel !== channel
                    ) {
                        return
                    }
                    subscription.onTranscriptionProgress?.({
                        subscriptionId: subscription.subscriptionId,
                        jobId: subscription.jobId,
                    })
                },
            )

            subscription.channel = channel
            channel.subscribe((status, error) => {
                if (
                    !this.isCurrent(subscription) ||
                    subscription.channel !== channel
                ) {
                    return
                }
                if (status === 'SUBSCRIBED') {
                    subscription.onReady({
                        subscriptionId: subscription.subscriptionId,
                        jobId: subscription.jobId,
                    })
                    return
                }
                if (
                    status !== 'CHANNEL_ERROR' &&
                    status !== 'TIMED_OUT' &&
                    status !== 'CLOSED'
                ) {
                    return
                }

                subscription.channel = undefined
                void this.deps.db.removeChannel(channel)
                const errorMessage = error?.message
                    ? `Realtime subscription failed: ${status}: ${error.message}`
                    : `Realtime subscription failed: ${status}`
                subscription.onError({
                    subscriptionId: subscription.subscriptionId,
                    jobId: subscription.jobId,
                    error: new Error(errorMessage, { cause: error }),
                })
                this.scheduleRetry(subscription)
            })
        } catch (error) {
            this.deps.getServices().errorHandling.captureError(error, {
                context: 'content processing Realtime subscription',
                errorClass: 'yellow',
            })
            if (!this.isCurrent(subscription)) {
                return
            }
            if (subscription.channel) {
                const channel = subscription.channel
                subscription.channel = undefined
                void this.deps.db.removeChannel(channel)
            }
            subscription.onError({
                subscriptionId: subscription.subscriptionId,
                jobId: subscription.jobId,
                error:
                    error instanceof Error
                        ? error
                        : new Error(
                              'Unable to initialize Realtime authentication.',
                          ),
            })
            this.scheduleRetry(subscription)
        }
    }
}
