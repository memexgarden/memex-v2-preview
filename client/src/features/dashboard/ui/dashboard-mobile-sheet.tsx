import { type ReactNode } from 'react'
import { MobileBottomSheetPortal } from '@/features/mobile-bottom-sheet'
export default function DashboardMobileSheet(props: {
    isOpen: boolean
    title?: string
    ariaLabel: string
    portalContainer?: Element | DocumentFragment | null
    panelHeight?: string
    bodyPadding?: 'default' | 'none'
    scrollable?: boolean
    onClose: () => void
    shouldClose?: () => boolean
    children: ReactNode
}) {
    if (!props.isOpen || typeof document === 'undefined') {
        return null
    }
    const portalContainer = props.portalContainer ?? document.body
    if (portalContainer == null) {
        return null
    }
    return (
        <MobileBottomSheetPortal
            portalContainer={portalContainer}
            title={props.title}
            ariaLabel={props.ariaLabel}
            panelHeight={props.panelHeight}
            contentVariant="content"
            bodyPadding={props.bodyPadding}
            scrollable={props.scrollable}
            onClose={props.onClose}
            shouldClose={props.shouldClose}
        >
            {props.children}
        </MobileBottomSheetPortal>
    )
}
