import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Children, type FC, type ReactNode } from 'react'
import { EllipsisIcon } from '@/features/icons'

export interface ActionMenuProps {
    isVisible?: boolean
    actions: ReactNode
    className?: string
    /**
     * If true, the action buttons will always be visible and the dots will be hidden.
     */
    isOpen?: boolean
    onMouseEnter?: () => void
    onMouseLeave?: () => void
    activationElement?: ReactNode
    persistActivationElementOnHover?: boolean
    hoveredMainAction?: ReactNode
    blurActivationBackground?: boolean
}

export const ActionMenu: FC<ActionMenuProps> = ({
    isVisible = true,
    actions,
    className,
    isOpen,
    onMouseEnter,
    onMouseLeave,
    activationElement,
    persistActivationElementOnHover = false,
    hoveredMainAction,
    blurActivationBackground = false,
}) => {
    const actionList = Children.toArray(actions)
    const firstAction = actionList[0]
    const otherActions = actionList.slice(1)
    const shouldPersistActivationElementOnHover =
        persistActivationElementOnHover && activationElement != null
    const resolvedHoveredMainAction =
        hoveredMainAction ??
        (shouldPersistActivationElementOnHover && activationElement != null
            ? activationElement
            : firstAction)
    const triggerElement = activationElement || (
        <Button
            variant={'secondary'}
            size={'icon-sm'}
            aria-label={'Show actions'}
        >
            <EllipsisIcon className="shrink-0" />
        </Button>
    )

    if (!isVisible && !isOpen) {
        return null
    }

    return (
        <div
            role="presentation"
            className={cn(
                'group flex items-center absolute right-1.5 top-1.5 justify-end py-0.5 px-1 h-8.5 pointer-events-auto',
                blurActivationBackground && '',
                isOpen && '',
                className,
            )}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
            onClick={(event) => event.stopPropagation()}
        >
            <div
                className={cn(
                    'flex items-center gap-1',
                    isOpen && otherActions.length > 0
                        ? 'opacity-100 translate-x-0 max-w-xs mr-1'
                        : 'opacity-0 translate-x-5 max-w-0 mr-0 pointer-events-none',
                    otherActions.length > 0 &&
                        'group-hover:opacity-100 group-hover:translate-x-0 group-hover:max-w-xs group-hover:mr-1 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:translate-x-0 group-focus-within:max-w-xs group-focus-within:mr-1 group-focus-within:pointer-events-auto',
                    undefined,
                )}
            >
                {otherActions}
            </div>
            <div
                className={cn(
                    'items-center justify-center w-full h-full group-hover:hidden group-focus-within:hidden',
                    isOpen ? 'hidden' : 'flex',
                    undefined,
                )}
            >
                {triggerElement}
            </div>
            <div
                className={cn(
                    'items-center justify-center group-hover:flex group-focus-within:flex',
                    isOpen ? 'flex' : 'hidden',
                    undefined,
                )}
            >
                {resolvedHoveredMainAction}
            </div>
        </div>
    )
}
