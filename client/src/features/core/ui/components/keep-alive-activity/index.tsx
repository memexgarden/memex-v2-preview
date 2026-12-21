import { Activity, type ReactNode } from 'react'
import { KeepAliveContext } from '@/features/core/logic/keep-alive-context'
import { useLogic } from '@/features/core/logic/use-logic'
import { KeepAliveScopeLogic } from '@/features/core/ui/keep-alive-scope-logic'

export function KeepAliveActivity(props: {
    hidden: boolean
    children: ReactNode
}) {
    const { logic } = useLogic({
        LogicClass: KeepAliveScopeLogic,
        deps: {},
        inputs: { hidden: props.hidden },
    })

    return (
        <Activity mode={props.hidden ? 'hidden' : 'visible'}>
            <KeepAliveContext value={logic}>{props.children}</KeepAliveContext>
        </Activity>
    )
}
