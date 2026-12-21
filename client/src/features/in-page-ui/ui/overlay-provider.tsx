import type { FC, PropsWithChildren } from 'react'
import { useUIContext } from '@/ui-scripts/context-provider'
import { OverlayRegistryProvider } from '@/features/core/ui/components/overlay'

export const OverlayProvider: FC<PropsWithChildren> = ({ children }) => {
    const context = useUIContext()

    return (
        <OverlayRegistryProvider registry={context.globalLogic}>
            {children}
        </OverlayRegistryProvider>
    )
}
