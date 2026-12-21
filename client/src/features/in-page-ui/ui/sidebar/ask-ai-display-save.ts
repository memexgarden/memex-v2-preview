import { Effect } from 'effect'
import type { SidebarLogicDependencies } from './logic-state'

/**
 * Saves on this device whether Ask AI opens floating or in the sidebar. On
 * failure it calls `revert`, then reports the error and shows it. It cannot be
 * interrupted (Rule W): the person's choice is saved, or reverted and reported,
 * even after the sidebar unmounts.
 */
export const saveAskAiDisplayEffect = (
    deps: Pick<SidebarLogicDependencies, 'globalLogic' | 'bgModules'>,
    display: 'floating' | 'sidebar',
    revert: () => void,
): Effect.Effect<void, unknown> =>
    Effect.uninterruptible(
        Effect.tryPromise({
            try: () =>
                deps.globalLogic.plugins.settings.updateSidebarModeLocalConfig({
                    askAiDisplay: display,
                }),
            catch: (error) => error,
        }).pipe(
            Effect.tapError((error) =>
                Effect.sync(() => {
                    revert()
                    deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'sidebar-set-ask-ai-display',
                            errorClass: 'red',
                        },
                    })
                    deps.globalLogic.events.emitDetached({
                        type: 'showError',
                        errorCategory: 'red',
                        message: 'Could not save where Ask AI opens.',
                    })
                }),
            ),
        ),
    )
