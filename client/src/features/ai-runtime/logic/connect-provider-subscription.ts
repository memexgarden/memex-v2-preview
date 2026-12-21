import type {
    AiRuntimeConnection,
    AiRuntimeProvider,
} from '@app/common/features/ai-runtime'
import type { AiExecutionsBackgroundRemoteInterface } from '../background/types'
import type { AiRuntimeSubscriptionCeremony } from '../services/types'

export interface ProviderSubscriptionConnectionOperation {
    result: Promise<AiRuntimeConnection | null>
    cancel: () => void
}

export function connectProviderSubscription(params: {
    aiExecutions: AiExecutionsBackgroundRemoteInterface
    provider: AiRuntimeProvider
    onSubscriptionRequired?: () => void
    onCeremonyUpdate?: (ceremony: AiRuntimeSubscriptionCeremony) => void
}): ProviderSubscriptionConnectionOperation {
    let isCancelled = false
    let activeCeremonyId: string | null = null

    const cancel = (): void => {
        if (isCancelled) return
        isCancelled = true

        if (activeCeremonyId) {
            void params.aiExecutions
                .cancelSubscription(activeCeremonyId)
                .catch(() => undefined)
        }
    }

    const validateConnection = async (
        connection: AiRuntimeConnection,
    ): Promise<AiRuntimeConnection> => {
        const validated = await params.aiExecutions.validateConnection(
            connection.id,
        )
        if (validated.status !== 'connected') {
            throw new Error(
                validated.error ??
                    'The subscription connection could not be verified.',
            )
        }
        return validated
    }

    const result = (async (): Promise<AiRuntimeConnection | null> => {
        const existingSubscriptions = (
            await params.aiExecutions.listConnections()
        ).filter(
            (connection) =>
                connection.provider === params.provider &&
                connection.authMode === 'subscription' &&
                connection.status === 'connected',
        )

        for (const existingSubscription of existingSubscriptions) {
            if (isCancelled) return null
            try {
                return await validateConnection(existingSubscription)
            } catch {
                // Try the next saved subscription before asking the user to log in.
            }
        }

        if (isCancelled) return null
        params.onSubscriptionRequired?.()

        let ceremony: AiRuntimeSubscriptionCeremony | null = null
        try {
            ceremony = await params.aiExecutions.startSubscription({
                provider: params.provider,
            })
            activeCeremonyId = ceremony.id
            if (isCancelled) {
                await params.aiExecutions
                    .cancelSubscription(ceremony.id)
                    .catch(() => undefined)
                return null
            }
            params.onCeremonyUpdate?.(ceremony)

            let latestCeremony = ceremony
            for await (const update of params.aiExecutions.streamSubscription(
                ceremony.id,
                { timeoutMs: 0 },
            )) {
                if (isCancelled) return null
                latestCeremony = update
                params.onCeremonyUpdate?.(update)
            }

            if (
                latestCeremony.status !== 'completed' ||
                !latestCeremony.connection
            ) {
                throw new Error(
                    latestCeremony.error ??
                        'The subscription connection ended before sign-in completed.',
                )
            }
            if (isCancelled) return null

            activeCeremonyId = null
            return await validateConnection(latestCeremony.connection)
        } catch (error) {
            if (isCancelled) return null

            let resolvedError = error
            if (ceremony) {
                try {
                    const reconciled =
                        await params.aiExecutions.getSubscription(ceremony.id)
                    if (isCancelled) return null
                    params.onCeremonyUpdate?.(reconciled)
                    if (
                        reconciled.status === 'completed' &&
                        reconciled.connection
                    ) {
                        activeCeremonyId = null
                        return await validateConnection(reconciled.connection)
                    }
                    if (reconciled.error) {
                        resolvedError = new Error(reconciled.error)
                    }
                } catch {
                    // Preserve the original subscription error if reconciliation fails.
                }
            }

            throw resolvedError
        }
    })()

    return { result, cancel }
}
