import type React from 'react'
import { useLogic } from '@/features/core/logic/use-logic'
import { cn } from '@/features/core/ui/coss/lib/utils'
import {
    MOBILE_GLASS_BOTTOM_ICON_CLASS,
    MOBILE_GLASS_TOP_ICON_CLASS,
} from '@/features/core/ui/mobile-glass'
import {
    GlassButton,
    GlassGroup,
} from '@/features/core/ui/project-registry/overlay-button/glass'
import { ChevronLeftIcon, EllipsisIcon } from '@/features/icons'
import type { IconSource } from '@/features/icons/types'
import { PhoneShellBarsLogic } from '../phone-shell-bars-logic'
import type { PhoneShellActionId, PhoneShellHostAdapter } from '../types'

export interface PhoneShellActionConfig {
    icon: IconSource
    iconFilled?: boolean
    label: string
    ariaLabel?: string
    active?: boolean
    isDisabled?: boolean
    onClick: React.MouseEventHandler
}

export interface PhoneShellBarsProps {
    topBarRef?: React.Ref<HTMLElement>
    adapter: Pick<
        PhoneShellHostAdapter,
        'title' | 'canGoBack' | 'onBack' | 'actionIds' | 'barsPlacement'
    >
    actionConfigs: Partial<Record<PhoneShellActionId, PhoneShellActionConfig>>
    isMenuSheetOpen?: boolean
    onToggleMenuSheet: (triggerViewportY: number | null) => void
    /**
     * Optional icon renderer for hosts whose actions may use string icon keys
     * (which need the icon provider). Lucide icons render directly without it.
     */
    renderIcon?: (action: PhoneShellActionConfig) => React.ReactNode
}

interface ResolvedPhoneShellAction extends PhoneShellActionConfig {
    id: PhoneShellActionId
}

function renderDefaultActionIcon(
    action: PhoneShellActionConfig,
): React.ReactNode {
    if (typeof action.icon === 'string') {
        return null
    }
    const Glyph = action.icon
    return (
        <Glyph
            aria-hidden="true"
            className={cn('shrink-0', MOBILE_GLASS_BOTTOM_ICON_CLASS)}
            fill={action.iconFilled === true ? 'currentColor' : 'none'}
        />
    )
}

/**
 * The shared phone frame's floating glass top bar (Back, title pill, "…") and
 * bottom bar. Rendered by `PhoneShell` when `barsPlacement` is `'shell'`, and
 * directly by hosts that paint only the bars (the mobile in-app browser's
 * website view) so the bars stay free of bottom-sheet dependencies.
 */
export function PhoneShellBars(props: PhoneShellBarsProps) {
    const {
        topBarRef,
        adapter,
        actionConfigs,
        isMenuSheetOpen = false,
        onToggleMenuSheet,
        renderIcon,
    } = props

    const { logic } = useLogic({
        LogicClass: PhoneShellBarsLogic,
        deps: {},
        inputs: {
            onBack: adapter.onBack,
            onToggleMenuSheet,
        },
    })

    if ((adapter.barsPlacement ?? 'shell') === 'none') {
        return null
    }

    const title = adapter.title?.trim() || null
    const footerActions: ResolvedPhoneShellAction[] = adapter.actionIds.flatMap(
        (actionId): ResolvedPhoneShellAction[] => {
            const config = actionConfigs[actionId]
            if (config == null) {
                return []
            }
            return [{ ...config, id: actionId }]
        },
    )

    return (
        <>
            <nav
                ref={topBarRef}
                aria-label="Page navigation"
                data-testid="mobile-browser-top-bar"
                className={
                    'pointer-events-none fixed left-0 right-0 top-(--phone-shell-top-inset) z-1001 flex items-center justify-between gap-2 px-3 py-2'
                }
                style={
                    {
                        '--phone-shell-top-inset':
                            'env(safe-area-inset-top, 0px)',
                    } as React.CSSProperties
                }
            >
                {/* Each group takes the taps on its buttons, also on a disabled one, so none reaches the page. */}
                <div
                    className={
                        'pointer-events-auto flex shrink-0 items-center gap-2'
                    }
                >
                    <GlassButton
                        size="top-bar"
                        aria-label="Back"
                        disabled={!adapter.canGoBack}
                        onClick={logic.handleBackClick}
                    >
                        <ChevronLeftIcon
                            className={MOBILE_GLASS_TOP_ICON_CLASS}
                        />
                    </GlassButton>
                </div>
                {title != null ? (
                    <GlassGroup
                        data-testid="phone-shell-title-pill"
                        title={title}
                        className="pointer-events-auto w-full min-w-0 flex-1"
                    >
                        <span className="min-w-0 truncate text-sm font-medium text-foreground">
                            {title}
                        </span>
                    </GlassGroup>
                ) : null}
                <div
                    className={
                        'pointer-events-auto flex shrink-0 items-center gap-2'
                    }
                >
                    <GlassButton
                        size="top-bar"
                        aria-label="More"
                        aria-expanded={isMenuSheetOpen}
                        onClick={logic.handleMenuToggleClick}
                    >
                        <EllipsisIcon className={MOBILE_GLASS_TOP_ICON_CLASS} />
                    </GlassButton>
                </div>
            </nav>
            {footerActions.length > 0 ? (
                <nav
                    aria-label="Page actions"
                    data-testid="mobile-browser-footer"
                    className={
                        'pointer-events-none fixed bottom-(--phone-shell-bottom-inset) left-0 right-0 z-1001 flex flex-col items-center gap-2 px-3 py-2'
                    }
                    style={
                        {
                            '--phone-shell-bottom-inset':
                                'var(--memex-native-safe-area-inset-bottom, env(safe-area-inset-bottom, 0px))',
                        } as React.CSSProperties
                    }
                >
                    <div
                        className={
                            adapter.actionIds.includes('transcript') &&
                            footerActions.length > 4
                                ? 'pointer-events-auto flex w-full max-w-sm items-center justify-evenly'
                                : 'pointer-events-auto flex items-center justify-center gap-3'
                        }
                    >
                        {footerActions.map((action) => (
                            <GlassButton
                                key={action.id}
                                size="bottom-bar"
                                aria-label={action.ariaLabel ?? action.label}
                                aria-pressed={
                                    action.active === undefined
                                        ? undefined
                                        : action.active
                                }
                                data-pressed={
                                    action.active === true ? '' : undefined
                                }
                                disabled={action.isDisabled}
                                onClick={(event) =>
                                    logic.handleActionClick(
                                        event,
                                        action.onClick,
                                    )
                                }
                            >
                                {renderIcon != null
                                    ? renderIcon(action)
                                    : renderDefaultActionIcon(action)}
                            </GlassButton>
                        ))}
                    </div>
                </nav>
            ) : null}
        </>
    )
}
