import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { isNativeAppShell } from '@/features/ui-environment/device-info'
import { ContextualActionHeader } from './contextual-action-header'

export interface SmallScreenSidebarShellProps {
    title: ReactNode
    onBack: () => void
    backAriaLabel?: string
    rightAction?: ReactNode
    closeButtonPlacement?: 'leftBack' | 'rightClose'
    footerInset?: string
    includeBottomSafeArea?: boolean
    children: ReactNode
}

export const SmallScreenSidebarShell = (
    props: SmallScreenSidebarShellProps,
) => {
    const usesRightClose = props.closeButtonPlacement === 'rightClose'
    const bottomSafeArea =
        props.includeBottomSafeArea === false || isNativeAppShell()
            ? '0px'
            : 'env(safe-area-inset-bottom, 0px)'
    const bodyStyle: CSSProperties &
        Record<'--memex-small-screen-shell-bottom-safe-area', string> = {
        '--memex-small-screen-shell-bottom-safe-area': bottomSafeArea,
        paddingBottom: props.footerInset
            ? `calc(${props.footerInset} + var(--memex-small-screen-shell-bottom-safe-area))`
            : 'var(--memex-small-screen-shell-bottom-safe-area)',
    }
    return (
        <div
            className={cn(
                'h-full min-h-0 w-full bg-background flex flex-col overflow-hidden',
            )}
        >
            <ContextualActionHeader
                title={props.title}
                onBack={props.onBack}
                backAriaLabel={props.backAriaLabel}
                hideBackButton={usesRightClose}
                onClose={usesRightClose ? props.onBack : undefined}
                closeAriaLabel={props.backAriaLabel}
                rightAction={usesRightClose ? undefined : props.rightAction}
            />
            <div
                className={cn(
                    'flex flex-col flex-1 min-h-0 overflow-hidden box-border',
                )}
                style={bodyStyle}
            >
                {props.children}
            </div>
        </div>
    )
}
