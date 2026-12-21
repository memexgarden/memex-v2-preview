import { useEffect, type PropsWithChildren } from 'react'
import {
    createFrontendApp,
    composeFrontendApp,
    type FrontendAppDependencies,
} from '@/features/app-runtime/create-frontend-app'
import { DiagnosticLoggerService } from '@/features/error-handling/services/diagnostic-logger-service'
import { FrontendAppProvider } from '@/features/core/ui/frontend-app-context'
import type { ExtDependencies } from '@/types'
import { getUntracked } from 'proxy-compare'

const activeProviders = new WeakMap<
    ReturnType<typeof composeFrontendApp>,
    number
>()

const runtimes = new WeakMap<
    ExtDependencies['bgModules'],
    ReturnType<typeof composeFrontendApp>
>()

function getRuntimeKey(bgModules: ExtDependencies['bgModules']) {
    // A component can give the modules from the tracked state of a Logic, as a
    // proxy, so the runtime is found by the modules object itself.
    return getUntracked(bgModules) ?? bgModules
}

export function getUIFrontendRuntime(context: ExtDependencies) {
    const bgModules = getRuntimeKey(context.bgModules)
    let runtime = runtimes.get(bgModules)
    if (!runtime) {
        runtime = composeFrontendApp(
            {
                runtimeConfig: context.services.runtimeConfig,
                browserFile: context.services.browserFile,
                logger: new DiagnosticLoggerService({
                    captureError: (error, options) =>
                        context.bgModules.errorHandling.events.emitDetached({
                            type: 'captureError',
                            error,
                            options,
                        }),
                    captureMessage: (message, options) =>
                        context.bgModules.errorHandling.events.emitDetached({
                            type: 'captureMessage',
                            message,
                            options: options ?? {},
                        }),
                    setUser: () => {},
                }),
            },
            context.bgModules,
            null,
            context.storage ?? {},
        )
        runtimes.set(bgModules, runtime)
    }
    return runtime
}

export function UIFrontendAppProvider({
    context,
    children,
}: PropsWithChildren<{ context: ExtDependencies }>) {
    const runtime = getUIFrontendRuntime(context)
    const bgModules = getRuntimeKey(context.bgModules)
    // Effect: the shared frontend app runtime, started by its first provider and disposed when the last provider unmounts.
    useEffect(() => {
        runtime.start()
        activeProviders.set(runtime, (activeProviders.get(runtime) ?? 0) + 1)
        return () => {
            activeProviders.set(
                runtime,
                (activeProviders.get(runtime) ?? 1) - 1,
            )
            queueMicrotask(() => {
                if (
                    activeProviders.get(runtime) === 0 &&
                    runtimes.get(bgModules) === runtime
                ) {
                    runtime.dispose()
                    runtimes.delete(bgModules)
                }
            })
        }
    }, [runtime, bgModules])
    return (
        <FrontendAppProvider app={runtime.app}>{children}</FrontendAppProvider>
    )
}

export function disposeUIFrontendRuntime(context: ExtDependencies): void {
    const bgModules = getRuntimeKey(context.bgModules)
    runtimes.get(bgModules)?.dispose()
    runtimes.delete(bgModules)
}

export function registerUIFrontendRuntime(deps: FrontendAppDependencies): void {
    const bgModules = getRuntimeKey(deps.background)
    if (!runtimes.has(bgModules))
        runtimes.set(bgModules, createFrontendApp(deps))
}
