import type { FC, ReactNode } from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { HydratedOnlyLogic } from './hydrated-only-logic'

interface HydratedOnlyProps {
    children: ReactNode
    fallback?: ReactNode
}

export const HydratedOnly: FC<HydratedOnlyProps> = ({
    children,
    fallback = null,
}) => {
    const {
        state: { hasHydrated },
    } = useLogic({
        LogicClass: HydratedOnlyLogic,
        deps: {},
    })

    return hasHydrated ? <>{children}</> : <>{fallback}</>
}
