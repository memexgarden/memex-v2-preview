import {
    createContext,
    useEffect,
    type FC,
    type PropsWithChildren,
} from 'react'
import type { CSContextType } from './types'
import { createContextValue, useUIContext } from '@/ui-scripts/context-provider'
import type { ContentScriptGlobalUILogic } from '../features/global-ui-state/ui/content-script-logic'

export const CSContext = createContext<CSContextType | null>(null)

export type CSContextProviderProps = PropsWithChildren<
    Pick<CSContextType, 'shadowRoot'>
>

export const CSContextProvider: FC<CSContextProviderProps> = ({
    shadowRoot,
    children,
}) => {
    const { services, bgModules, globalLogic, events, uiCapabilities } =
        useUIContext<ContentScriptGlobalUILogic>()

    // Effect: the keyboard shortcuts service and its page listeners, held while the content script UI is mounted.
    useEffect(() => {
        let isActive = true

        void services.keyboardShortcuts.initialize().catch((error) => {
            if (isActive) {
                services.logger.error(
                    'Failed to initialize keyboard shortcuts',
                    { error },
                )
            }
        })

        return () => {
            isActive = false
            void services.keyboardShortcuts.cleanup().catch((error) => {
                services.logger.error('Failed to clean up keyboard shortcuts', {
                    error,
                })
            })
        }
    }, [services.keyboardShortcuts, services.logger])

    return (
        <CSContext.Provider
            value={
                createContextValue({
                    services,
                    bgModules,
                    globalLogic,
                    shadowRoot,
                    events,
                    uiCapabilities,
                }) as CSContextType
            }
        >
            {children}
        </CSContext.Provider>
    )
}

export function useCSContext(): CSContextType {
    return useUIContext<ContentScriptGlobalUILogic>() as CSContextType
}
