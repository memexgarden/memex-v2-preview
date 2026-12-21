import { Logic } from '@app/common/features/core/logic/logic'
import { isDashboardRootPath } from '@/features/dashboard/utils/is-forced-mobile-dashboard'
import { postMobileWebViewReady } from '@/features/mobile-browser/ui/mobile-browser-messages'
import type { OptionsContextType } from '@/options-script/types'
import { isAuthLikePath } from './web-app-boot-state'

type WebAppRouteKeyboardShortcutsLogicDeps = {
    keyboardShortcuts: Pick<
        OptionsContextType['services']['keyboardShortcuts'],
        'initialize'
    >
    bgModules: Pick<OptionsContextType['bgModules'], 'errorHandling'>
    events: OptionsContextType['events']
}

/**
 * Starts the keyboard shortcuts once the route's content has mounted, so they
 * never delay its first render. Bindings made before that wait in the service.
 */
export class WebAppRouteKeyboardShortcutsLogic extends Logic<
    WebAppRouteKeyboardShortcutsLogicDeps,
    Record<string, never>
> {
    constructor(deps: WebAppRouteKeyboardShortcutsLogicDeps) {
        super({ deps, initialState: {} })
    }

    protected async onInitialize(): Promise<void> {
        if (
            typeof window !== 'undefined' &&
            typeof window.requestAnimationFrame === 'function' &&
            !isDashboardRootPath(window.location.pathname) &&
            !isAuthLikePath(window.location.pathname)
        ) {
            let readyTimer: ReturnType<typeof setTimeout> | null = null
            const frameId = window.requestAnimationFrame(() => {
                readyTimer = setTimeout(() => {
                    readyTimer = null
                    postMobileWebViewReady('app')
                }, 0)
            })
            this.registerCleanup(() => {
                window.cancelAnimationFrame(frameId)
                if (readyTimer != null) {
                    clearTimeout(readyTimer)
                    readyTimer = null
                }
            })
        }
        try {
            await this.deps.keyboardShortcuts.initialize()
        } catch (error) {
            this.deps.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'web-app:keyboard-shortcuts-initialize',
                    errorClass: 'yellow',
                },
            })
            if (this.signal.aborted) {
                return
            }
            this.deps.events.emitDetached({
                type: 'showError',
                errorCategory: 'yellow',
                message:
                    'Keyboard shortcuts could not start. Reload the page to try again.',
            })
        }
    }
}
