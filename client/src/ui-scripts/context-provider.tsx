import { UIFrontendAppProvider } from './frontend-app-runtime'
import { createContext, useContext, useEffect, type ReactNode } from 'react'
import { InitializationCancelledError } from '@app/common/features/core/logic/logic'
import { FullScreenOverlayProvider } from '@/features/core/ui/full-screen-overlay-context'
import { GlobalLogicProvider } from '@/features/core/ui/global-logic-provider'
import { OverlayRegistryProvider } from '@/features/core/ui/components/overlay'
import type {
    BaseGlobalUILogicType,
    ExtUIContextType,
} from '@/ui-scripts/types'

// Use 'any' here because this is the internal React storage.
// We will cast it to the correct specialized type in the hook.
// oxlint-disable-next-line typescript/no-explicit-any
export const ExtUIContext = createContext<ExtUIContextType<any> | null>(null)
export interface ExtUIContextProviderProps extends Omit<
    ExtUIContextType,
    'globalState'
> {
    globalState?: ExtUIContextType['globalState']
    /**
     * `external` when the host initializes and cleans up the global Logic
     * itself; otherwise the provider does it for its first and last owner.
     */
    lifecycle?: 'external'
    children: ReactNode
}
const globalLogicOwners = new WeakMap<
    BaseGlobalUILogicType,
    {
        activeEffects: number
        initializationAttempted: boolean
    }
>()
// One value object per set of services: the global state is read through a
// getter, so a state change does not rebuild the value and does not rerender
// every component that reads the context. Components subscribe to the part of
// the global state they show with `useLogicState(globalLogic)`.
export function createContextValue(
    props: Omit<ExtUIContextProviderProps, 'children' | 'globalState'>,
): ExtUIContextType {
    const { globalLogic } = props
    return {
        services: props.services,
        bgModules: props.bgModules,
        events: props.events,
        globalLogic,
        get globalState() {
            return globalLogic.state
        },
        shadowRoot: props.shadowRoot,
        uiCapabilities: props.uiCapabilities,
    }
}
function ContextValueProvider({
    services,
    bgModules,
    events,
    children,
    globalLogic,
    shadowRoot,
    uiCapabilities,
}: ExtUIContextProviderProps) {
    const value = createContextValue({
        services,
        bgModules,
        events,
        globalLogic,
        shadowRoot,
        uiCapabilities,
    })
    return (
        <ExtUIContext.Provider value={value}>
            <FullScreenOverlayProvider
                globalLogic={globalLogic}
                shadowRoot={shadowRoot}
            >
                <OverlayRegistryProvider registry={globalLogic}>
                    {children}
                </OverlayRegistryProvider>
            </FullScreenOverlayProvider>
        </ExtUIContext.Provider>
    )
}
function ManagedExtUIContextProvider(props: ExtUIContextProviderProps) {
    // Effect: lifecycle of the global UI Logic created outside React, initialized by its first owner and cleaned up when the last owner unmounts.
    useEffect(() => {
        const globalLogic = props.globalLogic
        const owner = globalLogicOwners.get(globalLogic) ?? {
            activeEffects: 0,
            initializationAttempted: false,
        }
        globalLogicOwners.set(globalLogic, owner)
        owner.activeEffects++
        if (!owner.initializationAttempted) {
            owner.initializationAttempted = true
            void globalLogic.initialize().catch((error: unknown) => {
                if (!(error instanceof InitializationCancelledError)) {
                    props.services.logger.error(
                        'Global UI initialization failed',
                        { error },
                    )
                    void Promise.reject(error)
                }
            })
        }
        return () => {
            owner.activeEffects--
            queueMicrotask(() => {
                if (
                    owner.activeEffects === 0 &&
                    globalLogicOwners.get(globalLogic) === owner
                ) {
                    globalLogicOwners.delete(globalLogic)
                    void globalLogic.cleanup()
                }
            })
        }
    }, [props.globalLogic, props.services.logger])
    return <ContextValueProvider {...props} />
}
function StaticExtUIContextProvider(props: ExtUIContextProviderProps) {
    return <ContextValueProvider {...props} />
}
export function ExtUIContextProvider(props: ExtUIContextProviderProps) {
    return (
        <UIFrontendAppProvider context={props}>
            <GlobalLogicProvider>
                {/* oxlint-disable-next-line memex-logic/no-render-global-state -- a prop that picks the provider, not the context getter */}
                {props.lifecycle === 'external' || props.globalState != null ? (
                    <StaticExtUIContextProvider {...props} />
                ) : (
                    <ManagedExtUIContextProvider {...props} />
                )}
            </GlobalLogicProvider>
        </UIFrontendAppProvider>
    )
}
export function useUIContext<
    GlobalUILogicType extends BaseGlobalUILogicType,
>(): ExtUIContextType<GlobalUILogicType> {
    const context = useContext(ExtUIContext)
    if (!context) {
        throw new Error(
            'useUIContext must be used within a ExtUIContextProvider',
        )
    }
    return context as ExtUIContextType<GlobalUILogicType>
}
