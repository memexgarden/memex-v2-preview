import { useUIContext } from '@/ui-scripts/context-provider'
import { Button } from '@/features/core/ui/coss/button'
import { Kbd } from '@/features/core/ui/coss/kbd'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { useLogic } from '@/features/core/logic/use-logic'
import { KeyboardShortcutInputLogic } from './logic'
interface KeyboardShortcutInputProps {
    value: [string, string]
    disabled?: boolean
    onSave: (newShortcut: [string, string]) => Promise<void>
    label: string
}
export const KeyboardShortcutInput = ({
    value,
    disabled,
    onSave,
    label,
}: KeyboardShortcutInputProps) => {
    const { services } = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: KeyboardShortcutInputLogic,
        deps: { logger: services.logger },
        inputs: {
            value,
            disabled,
            onSave,
        },
    })
    const { setContainerRef } = logic
    const displayValue = logic.getDisplayValue(state, value)
    return (
        <div ref={setContainerRef}>
            <Button
                onClick={logic.handleClick}
                onMouseDown={logic.handleMouseDown}
                tabIndex={disabled ? -1 : 0}
                className={cn('min-w-22.5 relative', undefined)}
                disabled={disabled}
                aria-pressed={state.isEditing}
                aria-label={`${label} shortcut`}
                variant={'outline'}
            >
                <>
                    <Kbd className={cn('whitespace-nowrap', undefined)}>
                        {<>{displayValue}</>}
                    </Kbd>
                </>
            </Button>
        </div>
    )
}
