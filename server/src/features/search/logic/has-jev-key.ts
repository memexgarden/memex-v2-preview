import { Effect } from 'effect'
import type { FunctionHandlerDeps } from '../../../functions/types'

/** Without Jev a search neither classifies its query nor reranks its results. */
export const hasJevKeyEffect = ({
    services,
}: Pick<FunctionHandlerDeps, 'services'>): Effect.Effect<boolean, unknown> =>
    services.typeSafe.hasApiKey()
        ? Effect.succeed(true)
        : Effect.tryPromise({
              try: () => services.openRouter.supportsChat(),
              catch: (error) => error,
          })

/** Without Jev a search neither classifies its query nor reranks its results. */
export const hasJevKey = async ({
    services,
}: Pick<FunctionHandlerDeps, 'services'>): Promise<boolean> =>
    services.typeSafe.hasApiKey() || (await services.openRouter.supportsChat())
