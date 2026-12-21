import { ConsoleLoggerService } from '@app/common/features/core/services/console-logger-service'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    UIFrontendAppProvider,
    disposeUIFrontendRuntime,
} from '@/ui-scripts/frontend-app-runtime'
import { useSyncExternalStore, type FC, type PropsWithChildren } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import type { ObsidianSidebarBridgeServiceInterface } from '@/features/obsidian/types'
import { ObsidianRuntimeViewLogic } from '@/features/obsidian/ui/obsidian-runtime-view-logic'
import { MemexThemeProvider } from '@/features/ui-theme/memex-theme-provider'
import { FontLoader } from '@/features/ui-theme/font-loader'
import type {
    AuthSessionPayload,
    OAuthProviderId,
} from '@app/common/features/auth/services/types'
import { setupWebPlatformContext } from '../web/web-platform-setup'
import { OverlayProvider } from '@/features/in-page-ui/ui/overlay-provider'
import {
    getObsidianHostedAuthUrl,
    OBSIDIAN_SIGN_IN_QUERY_PARAM,
} from '@/features/obsidian/sidebar-iframe-bridge'
import type { ObsidianPendingSignInInterface } from './obsidian-pending-sign-in-logic'
import type { ObsidianExternalUrlServiceInterface } from '@/features/obsidian/services/types'
import type { OptionsContextType } from '@/options-script/types'
import { ExtUIContext, createContextValue } from '@/ui-scripts/context-provider'
import type { UITheme } from '@/utils/ui-theme-bootstrap'
import { OBSIDIAN_INLINE_RESULT_CARD_ICONS } from './inline-result-card-icons'

export interface ObsidianRuntimeContextValue extends Omit<
    OptionsContextType,
    'globalState'
> {
    globalState: OptionsContextType['globalLogic']['state']
}

export interface ObsidianRuntimeOptions {
    externalUrls: ObsidianExternalUrlServiceInterface
    pendingSignIn: ObsidianPendingSignInInterface
    sidebarBaseUrl: string
    sidebarBridge: ObsidianSidebarBridgeServiceInterface
    resolveRuntimeUrl?: (path: string) => string | null
    initialTheme?: UITheme
}

export class ObsidianRuntime {
    readonly logger: LoggerServiceInterface = new ConsoleLoggerService({
        minLevel: 'debug',
    })
    private contextPromise: Promise<OptionsContextType> | null = null
    private context: OptionsContextType | null = null
    private contextValue: ObsidianRuntimeContextValue | null = null
    private stateListeners = new Set<() => void>()
    private unsubscribeGlobalState: (() => void) | null = null
    private hostTheme: UITheme
    readonly externalUrls: ObsidianExternalUrlServiceInterface

    constructor(private readonly options: ObsidianRuntimeOptions) {
        this.externalUrls = options.externalUrls
        this.hostTheme = options.initialTheme ?? 'dark'
    }

    get sidebarBaseUrl(): string {
        return this.options.sidebarBaseUrl
    }

    get sidebarBridge(): ObsidianSidebarBridgeServiceInterface {
        return this.options.sidebarBridge
    }

    async ensureContext(): Promise<OptionsContextType> {
        if (this.context != null) {
            return this.context
        }
        if (this.contextPromise == null) {
            const pendingContext = this.createContext()
            this.contextPromise = pendingContext
            try {
                return await pendingContext
            } finally {
                if (this.contextPromise === pendingContext) {
                    this.contextPromise = null
                }
            }
        }
        return this.contextPromise
    }

    private async createContext(): Promise<OptionsContextType> {
        const context = await setupWebPlatformContext({
            disableExtensionAuthSync: true,
            disableSystemThemeDetection: true,
            disablePersistedThemeBootstrap: true,
            disableDocumentThemeBootstrap: true,
            initialTheme: this.hostTheme,
            resolveRuntimeUrl: this.options.resolveRuntimeUrl,
            inlineIcons: OBSIDIAN_INLINE_RESULT_CARD_ICONS,
        })

        try {
            await context.globalLogic.initialize()
        } catch (error) {
            disposeUIFrontendRuntime(context)
            throw error
        }
        this.applyHostColorThemeToContext(context)
        this.attachStateListener(context)
        this.context = context

        return context
    }

    private applyHostColorThemeToContext(context: OptionsContextType): void {
        context.globalLogic.applyHostColorTheme(this.hostTheme)
    }

    private attachStateListener(context: OptionsContextType): void {
        const logic = context.globalLogic
        this.unsubscribeGlobalState = logic.subscribe(() => {
            for (const listener of this.stateListeners) {
                listener()
            }
        })
    }

    getContextValue(): ObsidianRuntimeContextValue {
        if (this.context == null) {
            throw new Error('Obsidian runtime has not been initialized')
        }

        if (this.contextValue == null) {
            this.contextValue = createContextValue({
                services: this.context.services,
                bgModules: this.context.bgModules,
                globalLogic: this.context.globalLogic,
                events: this.context.events,
                uiCapabilities: this.context.uiCapabilities,
            }) as ObsidianRuntimeContextValue
        }
        return this.contextValue
    }

    subscribeState(listener: () => void): () => void {
        this.stateListeners.add(listener)
        return () => {
            this.stateListeners.delete(listener)
        }
    }

    getStateSnapshot(): OptionsContextType['globalLogic']['state'] {
        if (this.context == null) {
            throw new Error('Obsidian runtime has not been initialized')
        }
        return this.context.globalLogic.state
    }

    setHostColorTheme(theme: UITheme): void {
        this.hostTheme = theme
        if (this.context == null) {
            return
        }

        this.applyHostColorThemeToContext(this.context)
    }

    async startOAuthLogin(): Promise<string | null> {
        return getObsidianHostedAuthUrl({
            baseUrl: this.sidebarBaseUrl,
            signInId: this.options.pendingSignIn.start(),
        })
    }

    async completeOAuthFromCallbackUrl(
        callbackUrl: string,
        provider: OAuthProviderId = 'google',
    ): Promise<void> {
        if (
            !this.options.pendingSignIn.take(
                new URL(callbackUrl).searchParams.get(
                    OBSIDIAN_SIGN_IN_QUERY_PARAM,
                ),
            )
        ) {
            throw new Error(
                'This sign-in was not started from Obsidian, or it expired. Start the login again.',
            )
        }
        const context = await this.ensureContext()
        await context.bgModules.auth.completeOAuthFromCallbackUrl(
            callbackUrl,
            provider,
        )
        await context.bgModules.auth.confirmAuth()
    }

    async getAuthSession(): Promise<AuthSessionPayload | null> {
        const context = await this.ensureContext()

        try {
            return await context.bgModules.auth.refreshIdToken()
        } catch {
            return null
        }
    }

    async dispose(): Promise<void> {
        this.stateListeners.clear()
        this.unsubscribeGlobalState?.()
        this.unsubscribeGlobalState = null

        if (this.context != null) {
            disposeUIFrontendRuntime(this.context)
            await this.context.globalLogic.cleanup()
        }

        this.context = null
        this.contextValue = null
        this.contextPromise = null
    }
}

const ObsidianRuntimeContent: FC<
    PropsWithChildren<{
        runtime: ObsidianRuntime
        isolationRoot?: ShadowRoot
    }>
> = ({ runtime, isolationRoot, children }) => {
    const { logic } = useLogic({
        LogicClass: ObsidianRuntimeViewLogic,
        deps: { runtime },
    })
    const colorTheme = useSyncExternalStore(
        logic.subscribeRuntime,
        logic.getColorTheme,
    )
    const runtimeContext = runtime.getContextValue()
    const contextValue = createContextValue({
        services: runtimeContext.services,
        bgModules: runtimeContext.bgModules,
        globalLogic: runtimeContext.globalLogic,
        events: runtimeContext.events,
        uiCapabilities: runtimeContext.uiCapabilities,
        shadowRoot: isolationRoot,
    })

    const content = (
        <MemexThemeProvider
            theme={colorTheme}
            defaultTheme="dark"
            iconsService={runtimeContext.services.icons}
            cssVariableTarget={isolationRoot}
        >
            <FontLoader />
            <ExtUIContext.Provider value={contextValue}>
                <OverlayProvider>{children}</OverlayProvider>
            </ExtUIContext.Provider>
        </MemexThemeProvider>
    )

    return content
}

export const ObsidianRuntimeProvider: typeof ObsidianRuntimeContent = (
    props,
) => (
    <UIFrontendAppProvider context={props.runtime.getContextValue()}>
        <ObsidianRuntimeContent {...props} />
    </UIFrontendAppProvider>
)
