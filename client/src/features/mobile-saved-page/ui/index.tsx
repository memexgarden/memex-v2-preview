import { useEffect, type ComponentType, type PropsWithChildren } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import type { ThemeProviderProps } from '@/features/ui-theme/types'
import type { MobileSavedPageNativeBridgeServiceInterface } from '../services/native-bridge'
import { MobileSavedPageRootLogic } from './root-logic'
import { SavedPageContent } from './saved-page-content'

/** The screen the mobile app shows after the person shares a link. */
export function MobileSavedPage({
    bridge,
    themeProvider: ThemeProvider,
}: {
    bridge: MobileSavedPageNativeBridgeServiceInterface
    themeProvider: ComponentType<
        PropsWithChildren<Pick<ThemeProviderProps, 'theme'>>
    >
}) {
    const { logic, state } = useLogic({
        LogicClass: MobileSavedPageRootLogic,
        deps: { bridge },
    })
    const native = state.native
    const screenId = native?.screenId ?? null
    // Effect: animation frame after which the app is told that the screen of this share painted.
    useEffect(() => {
        if (!screenId) return
        const frame = requestAnimationFrame(() =>
            logic.notifyPresented(screenId),
        )
        return () => cancelAnimationFrame(frame)
    }, [logic, screenId])

    // The app answers the ready message with its state; nothing to show before.
    if (!native) return null

    return (
        <ThemeProvider theme={native.themeVariant}>
            <SavedPageContent
                key={native.screenId ?? undefined}
                native={native}
                bridge={bridge}
            />
        </ThemeProvider>
    )
}
