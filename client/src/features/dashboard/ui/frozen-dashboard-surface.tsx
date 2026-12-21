import { type ReactNode } from 'react'
import { FrozenDashboardSurfaceLogic } from './frozen-dashboard-surface-logic'
import { useLogic } from '@/features/core/logic/use-logic'
export function FrozenDashboardSurface(props: {
    isActive: boolean
    children: ReactNode
}) {
    const { logic, state } = useLogic({
        LogicClass: FrozenDashboardSurfaceLogic,
        deps: {},
        inputs: props,
    })
    return (
        <>{logic.getVisibleChildren(state, props.isActive, props.children)}</>
    )
}
