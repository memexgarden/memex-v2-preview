import { runBoundaryEffect } from '~/features/core/handlers/handler-effect'
import { ContentBodiesLogic } from '~/features/content-bodies/logic/content-bodies-logic'
import { NamedEntitiesLogic } from '~/features/named-entities/logic/named-entities-logic'
import { NamedEntityIndexingLogic } from '~/features/named-entities/logic/named-entity-indexing-logic'
import { JevEvaluationLogic } from '~/features/typesafe'
import type { BackendLogicProps } from './types'
import { getContentProcessingBillingContext } from './utils/content-processing-billing-context'
import {
    getPositiveIntegerEnvValue,
    isVerboseBatchLoggingEnabled,
    isVitestRuntime,
} from './workflow-env-helpers'

export function createNamedEntityIndexingWorkflow(
    deps: BackendLogicProps<
        | 'namedEntities'
        | 'namedEntitiesIndexing'
        | 'namedEntitiesQdrant'
        | 'contentBodies',
        'openRouter' | 'typeSafe' | 'backendSentry' | 'logger'
    >,
): NamedEntityIndexingLogic {
    const batchLimits = {
        maxBatchChars: getPositiveIntegerEnvValue(
            'NAMED_ENTITY_MAX_BATCH_CHARS',
        ),
        maxBatchUnits: getPositiveIntegerEnvValue(
            'NAMED_ENTITY_MAX_BATCH_UNITS',
        ),
    }
    const namedEntities = new NamedEntitiesLogic({
        storage: {
            namedEntities: deps.storage.namedEntities,
            namedEntitiesQdrant: deps.storage.namedEntitiesQdrant,
        },
        services: {
            openRouter: deps.services.openRouter,
            logger: deps.services.logger,
        },
        batchLimits,
        createEvaluator: (userId) => {
            const evaluator = new JevEvaluationLogic({
                openRouter: deps.services.openRouter,
                typeSafe: deps.services.typeSafe,
                backendSentry: deps.services.backendSentry,
            }).forBillingContext(
                getContentProcessingBillingContext({
                    processingJobId: crypto.randomUUID(),
                    userId,
                }),
            )
            return {
                hasApiKey: () => evaluator.hasApiKey(),
                evaluate: (options) =>
                    runBoundaryEffect(evaluator.evaluate(options), {
                        signal: options.signal,
                    }),
            }
        },
    })

    const contentBodies = new ContentBodiesLogic({
        storage: { contentBodies: deps.storage.contentBodies },
    })

    return new NamedEntityIndexingLogic({
        storage: {
            namedEntitiesIndexing: deps.storage.namedEntitiesIndexing,
        },
        services: {
            openRouter: deps.services.openRouter,
            logger: deps.services.logger,
        },
        contentBodies,
        batchLimits,
        batchLogging: {
            isVitest: isVitestRuntime(),
            verbose: isVerboseBatchLoggingEnabled(),
        },
        resolution: {
            resolveMentions: namedEntities.resolveMentions.bind(namedEntities),
            persistResolution:
                namedEntities.persistResolution.bind(namedEntities),
        },
    })
}
