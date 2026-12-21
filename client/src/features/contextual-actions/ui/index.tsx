import { Button } from '@/features/core/ui/coss/button'
import { SourceIcon } from '@/features/icons/source-icon'
import { cva as Inlinecva } from 'class-variance-authority'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { isNativeAppShell } from '@/features/ui-environment/device-info'
const inlinefooterDropZoneLabelInnerIsDragOverVariants = Inlinecva('', {
    variants: {
        isDragOver: {
            active: '',
            idle: 'bg-background',
        },
    },
})
const inlinefooterActionSlotPhoneActionSizingVariants = Inlinecva('', {
    variants: {
        phoneActionSizing: {
            '0 0 auto': 'flex-none',
            '1 1 0': 'flex-1',
        },
    },
})
const InlineCONTEXTUAL_ACTION_FOOTER_HEIGHT = '56px'
const InlineCONTEXTUAL_ACTION_FOOTER_DROPZONE_HEIGHT = '112px'
const InlineCONTEXTUAL_ACTION_RIBBON_HEIGHT = '44px'
import type { CSSProperties } from 'react'
import type {
    ContextualActionFooterAction,
    ContextualActionFooterDropZone,
    ContextualActionFooterVariant,
} from './logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'

export {
    ContextualActionHeader,
    type ContextualActionHeaderProps,
} from './contextual-action-header'
export interface ContextualActionFooterProps {
    actions: ContextualActionFooterAction[]
    variant?: ContextualActionFooterVariant
    placement?: 'top' | 'bottom'
    phoneActionSizing?: 'equal' | 'content'
    buttonBorderRadius?: string
    bottomInset?: string
    includeBottomSafeArea?: boolean
    portalRoot?: HTMLElement | ShadowRoot
    testId?: string
    dropZone?: ContextualActionFooterDropZone
}
export {
    SmallScreenSidebarShell,
    type SmallScreenSidebarShellProps,
} from './small-screen-sidebar-shell'
export const ContextualActionFooter = (props: ContextualActionFooterProps) => {
    const variant = props.variant ?? 'phoneFooter'
    const placement = props.placement ?? 'bottom'
    const phoneActionSizing = props.phoneActionSizing ?? 'equal'
    const bottomSafeArea =
        props.includeBottomSafeArea === false || isNativeAppShell()
            ? '0px'
            : 'max(0px, env(safe-area-inset-bottom))'
    const footerStyle: CSSProperties &
        Record<'--memex-contextual-action-bottom-safe-area', string> = {
        '--memex-contextual-action-bottom-safe-area': bottomSafeArea,
    }
    return (
        <footer
            data-testid={props.testId ?? 'contextual-action-footer'}
            className={cn(
                'pointer-events-auto box-border bg-background',
                ...(variant === 'phoneFooter'
                    ? [
                          'fixed left-0 right-0 z-2147483646 items-center justify-center gap-2',
                      ]
                    : ['fixed right-0 z-1001 flex-row items-center gap-1 p-2']),
                undefined,
            )}
            style={
                {
                    ...(variant === 'phoneFooter'
                        ? {
                              bottom: props.bottomInset ?? '0',
                              minHeight: `calc(${props.dropZone?.isActive === true ? InlineCONTEXTUAL_ACTION_FOOTER_DROPZONE_HEIGHT : InlineCONTEXTUAL_ACTION_FOOTER_HEIGHT} + var(--memex-contextual-action-bottom-safe-area))`,
                              display:
                                  props.dropZone?.isActive === true
                                      ? 'grid'
                                      : 'flex',
                              gridTemplateColumns:
                                  props.dropZone?.isActive === true
                                      ? 'minmax(0, 1fr)'
                                      : 'none',
                              padding:
                                  '10px 12px calc(10px + var(--memex-contextual-action-bottom-safe-area))',
                              ...(props.dropZone?.isActive === true ? {} : {}),
                          }
                        : {
                              top: placement === 'top' ? 0 : 'auto',
                              bottom: placement === 'bottom' ? 0 : 'auto',
                              minHeight:
                                  props.dropZone?.isActive === true
                                      ? InlineCONTEXTUAL_ACTION_FOOTER_DROPZONE_HEIGHT
                                      : InlineCONTEXTUAL_ACTION_RIBBON_HEIGHT,
                              display:
                                  props.dropZone?.isActive === true
                                      ? 'grid'
                                      : 'flex',
                              gridTemplateColumns:
                                  props.dropZone?.isActive === true
                                      ? 'minmax(0, 1fr)'
                                      : 'none',
                              width:
                                  props.dropZone?.isActive === true
                                      ? 'min(420px, 100vw)'
                                      : 'auto',
                              ...(props.dropZone?.isActive === true ? {} : {}),
                          }),
                    ...footerStyle,
                } as CSSProperties
            }
        >
            {props.dropZone?.isActive ? (
                <div
                    data-testid={'contextual-action-footer-dropzone-label'}
                    onDragOver={props.dropZone.onDragOver}
                    onDragLeave={props.dropZone.onDragLeave}
                    onDrop={props.dropZone.onDrop}
                    className={cn(
                        'w-full min-w-0 flex self-stretch min-h-full box-border',
                        undefined,
                    )}
                >
                    <div
                        data-contextual-action-footer-dropzone-inner={'true'}
                        data-is-drag-over={
                            props.dropZone.isDragOver === true
                                ? 'true'
                                : 'false'
                        }
                        className={cn(
                            'w-full min-w-0 min-h-full flex items-center justify-center p-3 box-border text-foreground text-base text-center whitespace-nowrap',
                            inlinefooterDropZoneLabelInnerIsDragOverVariants({
                                isDragOver:
                                    props.dropZone.isDragOver === true
                                        ? 'active'
                                        : 'idle',
                            }),
                            undefined,
                        )}
                    >
                        {props.dropZone.label}
                    </div>
                </div>
            ) : (
                props.actions.map((action) => {
                    // Destructured so the compiler does not type `action` as a ref.
                    const { containerRef, buttonRef } = action
                    return (
                        <div
                            key={action.key}
                            ref={containerRef}
                            className={cn(
                                'relative flex items-center justify-center min-w-0',
                                variant === 'phoneFooter'
                                    ? 'min-w-0'
                                    : 'flex-none',
                                inlinefooterActionSlotPhoneActionSizingVariants(
                                    {
                                        phoneActionSizing:
                                            phoneActionSizing === 'content'
                                                ? '0 0 auto'
                                                : '1 1 0',
                                    },
                                ),
                                undefined,
                            )}
                        >
                            {action.button ?? (
                                <LazyTooltip
                                    render={<span className="inline-flex" />}
                                    placement={action.tooltipPlacement ?? 'top'}
                                    content={
                                        variant === 'phoneFooter'
                                            ? undefined
                                            : action.tooltip
                                    }
                                >
                                    <Button
                                        size={
                                            variant === 'phoneFooter'
                                                ? 'sm'
                                                : 'sm'
                                        }
                                        aria-label={action.ariaLabel}
                                        aria-pressed={
                                            action.active || action.isSelected
                                        }
                                        disabled={action.isDisabled}
                                        ref={buttonRef}
                                        onClick={action.onClick}
                                        onMouseDown={action.onMouseDown}
                                        onMouseLeave={action.onMouseLeave}
                                        className={
                                            variant === 'phoneFooter' &&
                                            phoneActionSizing === 'content'
                                                ? 'min-w-0 w-auto'
                                                : 'min-w-0 w-full'
                                        }
                                        variant={
                                            action.type === 'primary'
                                                ? 'default'
                                                : action.type === 'secondary'
                                                  ? 'outline'
                                                  : action.type === 'danger' ||
                                                      action.type === 'alert'
                                                    ? 'destructive'
                                                    : action.type === 'ghost'
                                                      ? 'ghost'
                                                      : 'secondary'
                                        }
                                    >
                                        {action.icon ? (
                                            <SourceIcon
                                                icon={action.icon}
                                                filled={action.iconFilled}
                                            />
                                        ) : null}
                                        {action.iconNode}
                                        {action.label}
                                    </Button>
                                </LazyTooltip>
                            )}
                            {action.dropdown}
                        </div>
                    )
                })
            )}
        </footer>
    )
}
