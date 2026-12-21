import { useContext, useEffect } from 'react'
import { OverlayHoverBoundaryContext } from '@/features/core/ui/components/overlay/context'
import { useLogic } from '@/features/core/logic/use-logic'
import { ContextSidebarHoverBoundaryLogic } from './hover-boundary-logic'

export const ContextSidebarHoverBoundaryContext = OverlayHoverBoundaryContext

export function useContextSidebarHoverBoundaryRegistry() {
    const { logic } = useLogic({
        LogicClass: ContextSidebarHoverBoundaryLogic,
        deps: {},
    })

    return {
        contextValue: logic.contextValue,
        containsHoverBoundaryTarget: logic.containsHoverBoundaryTarget,
    }
}

export function useRegisterContextSidebarHoverBoundary(
    element: HTMLElement | null,
) {
    const context = useContext(ContextSidebarHoverBoundaryContext)

    // Effect: registers the given DOM element as a hover boundary with the sidebar's registry while it is mounted.
    useEffect(() => {
        if (context == null || element == null) {
            return
        }

        return context.registerHoverBoundary(element)
    }, [context, element])
}

export function useContextSidebarHoverBoundary() {
    return useContext(ContextSidebarHoverBoundaryContext)
}
