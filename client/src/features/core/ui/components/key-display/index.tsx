import { Fragment } from 'react'
import { Kbd, KbdGroup } from '@/features/core/ui/coss/kbd'
import { useLogic } from '@/features/core/logic/use-logic'
import { useFrontendApp } from '@/features/core/ui/frontend-app-context'
import { KeyDisplayLogic } from './logic'
export { Kbd, KbdGroup } from '@/features/core/ui/coss/kbd'
export interface KeyDisplayProps {
    keys: string[]
    className?: string
}
export function KeyDisplay({ keys, className }: KeyDisplayProps) {
    const app = useFrontendApp()
    const { state } = useLogic({
        LogicClass: KeyDisplayLogic,
        deps: { bgModules: app.api.background, logger: app.services.logger },
        inputs: { keys },
    })
    if (!state.formattedKeys.length) return null
    return (
        <KbdGroup className={className}>
            {state.formattedKeys.map((key, index) => (
                <Fragment key={index}>
                    {index > 0 && <span aria-hidden="true">+</span>}
                    <Kbd>{key}</Kbd>
                </Fragment>
            ))}
        </KbdGroup>
    )
}
