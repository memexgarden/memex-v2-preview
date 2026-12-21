import { createContext, useContext, type PropsWithChildren } from 'react'
import { useNativeLogic } from '~/features/core/logic/use-native-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import {
    MobileAppLinkLogic,
    type MobileAppLinkLogicDeps,
} from './mobile-app-link-logic'
import type { WelcomeScreenSearchParams } from './welcome-screen-state'

const MobileAppLinkContext = createContext<MobileAppLinkLogic | null>(null)

export type MobileAppLinkProviderProps =
    PropsWithChildren<MobileAppLinkLogicDeps>

/** Reads the launch link and each later link the OS opens. */
export function MobileAppLinkProvider({
    children,
    appLinks,
    errorHandling,
}: MobileAppLinkProviderProps) {
    const { logic } = useNativeLogic({
        LogicClass: MobileAppLinkLogic,
        deps: { appLinks, errorHandling },
    })

    return (
        <MobileAppLinkContext.Provider value={logic}>
            {children}
        </MobileAppLinkContext.Provider>
    )
}

function useMobileAppLinkState() {
    const logic = useContext(MobileAppLinkContext)
    if (!logic) {
        throw new Error(
            'Mobile app link hooks must be used within a MobileAppLinkProvider',
        )
    }
    return useLogicState(logic)
}

/** Replaces expo-router's `useLocalSearchParams` for the welcome screen. */
export function useWelcomeScreenSearchParams(): WelcomeScreenSearchParams {
    return useMobileAppLinkState().searchParams
}

/** True once the launch link is read, so the welcome screen starts with it. */
export function useHasResolvedInitialAppLink(): boolean {
    const { resolveInitialLinkState } = useMobileAppLinkState()
    return (
        resolveInitialLinkState === 'success' ||
        resolveInitialLinkState === 'error'
    )
}
