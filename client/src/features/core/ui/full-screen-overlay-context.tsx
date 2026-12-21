import {
    createContext,
    useContext,
    type ComponentType,
    type ReactNode,
} from 'react'
import type { FullScreenOverlayGlobalLogic } from '@/features/global-ui-state/types'

export type FullScreenOverlayRegistry = Record<
    string,
    ComponentType<Record<string, unknown>>
>

export interface FullScreenOverlayContextValue {
    globalLogic: FullScreenOverlayGlobalLogic
    shadowRoot?: ShadowRoot
}

export interface FullScreenOverlayProviderProps extends FullScreenOverlayContextValue {
    children: ReactNode
}

const FullScreenOverlayContext =
    createContext<FullScreenOverlayContextValue | null>(null)

export function FullScreenOverlayProvider({
    children,
    globalLogic,
    shadowRoot,
}: FullScreenOverlayProviderProps) {
    return (
        <FullScreenOverlayContext.Provider
            value={{
                globalLogic,
                shadowRoot,
            }}
        >
            {children}
        </FullScreenOverlayContext.Provider>
    )
}

export function useFullScreenOverlayContext(): FullScreenOverlayContextValue {
    const context = useContext(FullScreenOverlayContext)
    if (!context) {
        throw new Error(
            'FullScreenOverlay must be used within a FullScreenOverlayProvider',
        )
    }

    return context
}
