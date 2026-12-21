import { Logic } from '@app/common/features/core/logic/logic'
import type { BackendLogicProps } from '../../core/logic/types'
import type { RailwayDeploymentWebhookWorkflow } from '../types'

const ALERT_EVENT_TYPES = new Set(['Deployment.failed', 'Deployment.crashed'])

type RailwayDeploymentWebhookLogicDeps = BackendLogicProps<
    never,
    'backendSentry'
>

export class RailwayDeploymentWebhookLogic extends Logic<
    RailwayDeploymentWebhookLogicDeps,
    Record<string, never>
> {
    constructor(deps: RailwayDeploymentWebhookLogicDeps) {
        super({ deps, initialState: {} })
    }

    async handle(
        event: Parameters<RailwayDeploymentWebhookWorkflow['handle']>[0],
    ): ReturnType<RailwayDeploymentWebhookWorkflow['handle']> {
        if (!ALERT_EVENT_TYPES.has(event.type)) {
            return { alerted: false, reason: 'event-ignored' }
        }

        if (event.resource.environment.name.toLowerCase() !== 'production') {
            return { alerted: false, reason: 'environment-ignored' }
        }

        const serviceName = event.resource.service.name
        const error = new Error(
            `${event.type} for Railway service ${serviceName}`,
        )
        error.name = 'RailwayDeploymentFailure'

        const delivered =
            await this.deps.services.backendSentry.captureExceptionAndFlush(
                error,
                {
                    context: 'railway-deployment-webhook',
                    fingerprint: [
                        'railway-deployment-failure',
                        event.type,
                        serviceName,
                    ],
                    tags: {
                        railway_event_type: event.type,
                        railway_service: serviceName,
                        railway_environment: event.resource.environment.name,
                    },
                    extras: {
                        branch: event.details?.branch,
                        commitAuthor: event.details?.commitAuthor,
                        commitHash: event.details?.commitHash,
                        commitMessage: event.details?.commitMessage,
                        deploymentId:
                            event.resource.deployment?.id ?? event.details?.id,
                        eventTimestamp: event.timestamp,
                        project: event.resource.project?.name,
                        severity: event.severity,
                        source: event.details?.source,
                        status: event.details?.status,
                        workspace: event.resource.workspace?.name,
                    },
                },
            )

        if (!delivered) {
            throw new Error(
                'Railway deployment alert could not be flushed to Sentry',
            )
        }

        return { alerted: true }
    }
}
