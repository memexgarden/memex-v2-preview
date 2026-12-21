import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { OptionsContextType } from '@/options-script/types'

/**
 * Loads the code that a route renders. Setup loads it next to the platform,
 * and the route renders it in the same commit as the context instead of
 * suspending after it. Declare it as a module-level constant: a different
 * function loads the module again.
 */
export type WebAppRouteModuleLoader<RouteModule> = () => Promise<RouteModule>

export interface LoadedWebAppRouteModule<RouteModule> {
    load: WebAppRouteModuleLoader<RouteModule>
    module: RouteModule
}

export type WebsiteBootResult<RouteModule> = {
    context: PromiseSettledResult<OptionsContextType>
    routeModule: PromiseSettledResult<RouteModule>
}

/** Owns website-route browser subscriptions and asynchronous lifecycles. */
export type WebsiteContextLogicInputs<RouteModule> = {
    initialBoot?: WebsiteBootResult<RouteModule>
    setupKey: string
    setup: () => Promise<OptionsContextType>
    loadRouteModule: WebAppRouteModuleLoader<RouteModule>
}

type WebsiteContextLogicState<RouteModule> = {
    context: OptionsContextType | null
    setupState: TaskState
    setupError: string | null
    routeModule: LoadedWebAppRouteModule<RouteModule> | null
    routeModuleState: TaskState
    routeModuleError: string | null
}

function getErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

interface WebsiteContextLogicDeps<RouteModule> {
    initialInputs: WebsiteContextLogicInputs<RouteModule>
    startContext: (context: OptionsContextType) => () => void
    captureSetupError: (error: unknown) => void
}

export class WebsiteContextLogic<RouteModule> extends Logic<
    WebsiteContextLogicDeps<RouteModule>,
    WebsiteContextLogicState<RouteModule>
> {
    private setupRunId = 0
    private isReady = false
    private lastSetupKey: string | null = null

    private failedBoot?: WebsiteBootResult<RouteModule>
    private activeContext: OptionsContextType | null = null
    private releaseContext?: () => void

    constructor(deps: WebsiteContextLogicDeps<RouteModule>) {
        const { initialBoot, loadRouteModule, setupKey } = deps.initialInputs
        const ready =
            initialBoot?.context.status === 'fulfilled' &&
            initialBoot.routeModule.status === 'fulfilled'
                ? {
                      context: initialBoot.context.value,
                      module: initialBoot.routeModule.value,
                  }
                : null
        super({
            deps,
            initialState: {
                context: ready?.context ?? null,
                setupState: ready ? 'success' : 'pristine',
                setupError: null,
                routeModule: ready
                    ? { load: loadRouteModule, module: ready.module }
                    : null,
                routeModuleState: ready ? 'success' : 'pristine',
                routeModuleError: null,
            },
        })
        this.failedBoot = ready ? undefined : initialBoot
        if (initialBoot) this.lastSetupKey = setupKey
    }

    private startContext(context: OptionsContextType): void {
        if (this.activeContext === context) return
        this.releaseContext?.()
        const dispose = this.deps.startContext(context)
        this.activeContext = context
        this.releaseContext = this.registerCleanup(() => {
            dispose()
            this.activeContext = null
            this.releaseContext = undefined
        })
    }

    async loadContext(): Promise<void> {
        const signal = this.signal
        if (signal.aborted) {
            return
        }
        const setupRunId = ++this.setupRunId
        const { setupKey, setup, loadRouteModule } = this.currentInputs
        this.lastSetupKey = setupKey
        this.setState({
            context: null,
            routeModule: null,
            setupState: 'running',
            setupError: null,
            routeModuleState: 'running',
            routeModuleError: null,
        })
        // The route's module loads next to the platform, so the route renders
        // in the same commit as the context.
        const [setupResult, routeModuleResult] = await Promise.allSettled([
            setup().then((context) => {
                // The global load starts as soon as setup finishes, even if a
                // special route is still waiting for its own chunk.
                if (!signal.aborted && setupRunId === this.setupRunId) {
                    this.startContext(context)
                }
                return context
            }),
            loadRouteModule(),
        ])
        if (
            signal.aborted ||
            setupRunId !== this.setupRunId ||
            setupKey !== this.currentInputs.setupKey
        ) {
            return
        }
        this.settleContext(loadRouteModule, setupResult, routeModuleResult)
    }

    private settleContext(
        loadRouteModule: WebAppRouteModuleLoader<RouteModule>,
        setupResult: PromiseSettledResult<OptionsContextType>,
        routeModuleResult: PromiseSettledResult<RouteModule>,
    ): void {
        if (setupResult.status === 'rejected') {
            this.deps.captureSetupError(setupResult.reason)
            console.error(
                'Failed to set up website context',
                setupResult.reason,
            )
            this.setState({
                setupState: 'error',
                setupError: getErrorMessage(setupResult.reason),
            })
            return
        }
        const context = setupResult.value
        this.setState({
            context,
            setupState: 'success',
            ...this.settleRouteModule(
                loadRouteModule,
                routeModuleResult,
                context,
            ),
        })
    }

    private async reloadRouteModule(): Promise<void> {
        const { loadRouteModule, setupKey } = this.currentInputs
        const signal = this.signal
        this.setState({ routeModuleState: 'running', routeModuleError: null })
        const [routeModuleResult] = await Promise.allSettled([
            loadRouteModule(),
        ])
        if (signal.aborted || setupKey !== this.currentInputs.setupKey) {
            return
        }
        this.setState(
            this.settleRouteModule(
                loadRouteModule,
                routeModuleResult,
                this.state.context,
            ),
        )
    }

    /**
     * The state for a finished module load. A load for a loader that the route
     * has replaced changes nothing. A failure is reported to the error system.
     */
    private settleRouteModule(
        load: WebAppRouteModuleLoader<RouteModule>,
        result: PromiseSettledResult<RouteModule>,
        context: OptionsContextType | null,
    ): Partial<WebsiteContextLogicState<RouteModule>> {
        if (load !== this.currentInputs.loadRouteModule) {
            return {}
        }
        if (result.status === 'fulfilled') {
            return {
                routeModule: { load, module: result.value },
                routeModuleState: 'success',
            }
        }
        console.error('Failed to load the route module', result.reason)
        context?.bgModules.errorHandling.events.emitDetached({
            type: 'captureError',
            error: result.reason,
            options: {
                context: 'web-app:route-module-load',
                errorClass: 'red',
            },
        })
        return {
            routeModuleState: 'error',
            routeModuleError: getErrorMessage(result.reason),
        }
    }

    protected async onCleanup(): Promise<void> {
        this.cancelContextSetup()
    }

    protected async onInitialize(): Promise<void> {
        this.isReady = true
        const failed = this.failedBoot
        this.failedBoot = undefined
        if (
            failed &&
            this.lastSetupKey === this.currentInputs.setupKey &&
            this.deps.initialInputs.loadRouteModule ===
                this.currentInputs.loadRouteModule
        ) {
            if (failed.context.status === 'fulfilled')
                this.startContext(failed.context.value)
            this.settleContext(
                this.currentInputs.loadRouteModule,
                failed.context,
                failed.routeModule,
            )
            return
        }
        const context = this.state.context
        if (
            this.lastSetupKey !== this.currentInputs.setupKey ||
            !context ||
            this.state.setupState !== 'success'
        ) {
            await this.loadContext()
            return
        }
        this.startContext(context)
        if (
            this.state.routeModule?.load !== this.currentInputs.loadRouteModule
        ) {
            await this.reloadRouteModule()
        }
    }

    protected onInputsChange(
        previous: WebsiteContextLogicInputs<RouteModule>,
    ): void {
        if (previous.setupKey !== this.currentInputs.setupKey) {
            this.releaseContext?.()
            this.cancelContextSetup()
            if (
                this.isReady &&
                this.lastSetupKey !== this.currentInputs.setupKey
            ) {
                void this.loadContext()
            }
            return
        }
        if (
            this.isReady &&
            previous.loadRouteModule !== this.currentInputs.loadRouteModule
        ) {
            void this.reloadRouteModule()
        }
    }

    cancelContextSetup = (): void => {
        this.setupRunId += 1
    }
}
