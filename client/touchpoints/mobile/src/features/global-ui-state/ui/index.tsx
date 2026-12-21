import type React from 'react'
import { GlobalUILogic } from './global-ui-logic'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import {
    AppDependenciesContext,
    GlobalLogicContext,
} from '~/features/core/ui/native-app-context'
import type { AppDependencies } from '~/setup/types'

export {
    useAppContext,
    useAppDependencies,
} from '~/features/core/ui/native-app-context'
export type { AppContextType } from '../types'

export type Props = React.PropsWithChildren<{ dependencies: AppDependencies }>

export const AppProvider: React.FC<Props> = ({ children, dependencies }) => {
    const { logic } = useNativeLogic({
        LogicClass: GlobalUILogic,
        deps: dependencies,
    })

    return (
        <AppDependenciesContext.Provider value={dependencies}>
            <GlobalLogicContext.Provider value={logic}>
                {children}
            </GlobalLogicContext.Provider>
        </AppDependenciesContext.Provider>
    )
}
