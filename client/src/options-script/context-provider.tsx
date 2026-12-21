import {
    createContext,
    useContext,
    type FC,
    type PropsWithChildren,
} from 'react'
import type { OptionsContextType } from './types'
import type { OptionsScriptGlobalUILogic } from '@/features/global-ui-state/ui/options-script-logic'
import { useUIContext } from '@/ui-scripts/context-provider'

export const OptionsContext = createContext<OptionsContextType | null>(null)

export type OptionsContextProviderProps = PropsWithChildren<{}>

export const OptionsContextProvider: FC<OptionsContextProviderProps> = ({
    children,
}) => {
    // The UI context value already reads the global state through a getter
    // and stays the same object, so it is passed on as it is.
    const context = useUIContext<OptionsScriptGlobalUILogic>()

    return (
        <OptionsContext.Provider value={context as OptionsContextType}>
            {children}
        </OptionsContext.Provider>
    )
}

export function useOptionsContext(): OptionsContextType {
    const context = useContext(OptionsContext)
    if (!context) {
        throw new Error(
            'useOptionsContext must be used within a OptionsContextProvider',
        )
    }
    return context
}
