import {
    Children,
    Fragment,
    isValidElement,
    type AriaRole,
    type HTMLAttributeAnchorTarget,
    type HTMLAttributes,
    type MouseEvent,
    type ReactNode,
} from 'react'
import type { IconSource } from '@/features/icons/types'
import type { Placement } from '../overlay'
import Icon from '../icon'

export interface ListMenuItem {
    id?: string
    label: ReactNode
    content?: ReactNode
    icon?: IconSource
    iconComponent?: ReactNode
    iconOriginalImage?: boolean
    ariaLabel?: string
    title?: string
    disabled?: boolean
    selected?: boolean
    multiline?: boolean
    density?: 'default' | 'roomy'
    testId?: string
    tooltipContent?: ReactNode
    tooltipPlacement?: Placement
    endAdornment?: ReactNode
    secondaryAction?: {
        ariaLabel: string
        icon: IconSource
        isDisabled?: boolean
        onClick: (event: MouseEvent<HTMLElement>) => void
    }
    role?: AriaRole
    href?: string
    target?: HTMLAttributeAnchorTarget
    rel?: string
    onClick: (event: MouseEvent<HTMLElement>) => void
}

export function supportsMenuBehavior(items: ListMenuItem[]) {
    return items.every(
        (item) =>
            item.secondaryAction == null &&
            !hasInteractiveContent(item.content ?? item.label) &&
            !hasInteractiveContent(item.endAdornment) &&
            !hasInteractiveContent(item.iconComponent) &&
            (item.role == null || item.role === 'menuitem'),
    )
}

function hasInteractiveContent(content: ReactNode): boolean {
    return Children.toArray(content).some((child) => {
        if (
            !isValidElement<
                HTMLAttributes<HTMLElement> & {
                    children?: ReactNode
                    onClick?: unknown
                }
            >(child)
        )
            return false
        const props = child.props
        if (
            props.role &&
            [
                'button',
                'link',
                'checkbox',
                'radio',
                'switch',
                'textbox',
                'combobox',
                'listbox',
                'menuitem',
                'tab',
                'slider',
                'spinbutton',
            ].includes(props.role)
        )
            return true
        if (
            props.onClick != null ||
            (props.tabIndex != null && props.tabIndex >= 0) ||
            props.contentEditable === true ||
            props.contentEditable === 'true'
        )
            return true
        if (typeof child.type === 'string') {
            if (
                [
                    'button',
                    'a',
                    'input',
                    'select',
                    'textarea',
                    'summary',
                    'iframe',
                ].includes(child.type)
            )
                return true
        } else if (child.type !== Fragment && child.type !== Icon) {
            return true
        }
        return hasInteractiveContent(props.children)
    })
}
