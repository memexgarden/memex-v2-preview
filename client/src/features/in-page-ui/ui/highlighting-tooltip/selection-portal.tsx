import type { ComponentProps } from 'react'
import { createPortal } from 'react-dom'
import type { OverlayPortal } from '@/features/core/ui/components/overlay'

export const SelectionPortal: ComponentProps<
    typeof OverlayPortal
>['portal'] = ({ children, container }) =>
    createPortal(
        <div style={{ display: 'contents' }}>{children}</div>,
        container as HTMLElement | ShadowRoot,
    )
