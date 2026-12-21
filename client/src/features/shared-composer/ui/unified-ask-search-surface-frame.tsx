import type { CSSProperties, ReactNode } from 'react'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { isNativeAppShell } from '@/features/core/ui/host-environment'
import { useLogic } from '@/features/core/logic/use-logic'
import { UnifiedAskSearchSurfaceFrameLogic } from './unified-ask-search-surface-frame-logic'
export type RenderUnifiedSurface = (slots: {
    topBar: ReactNode
    content: ReactNode
    composer?: ReactNode
}) => ReactNode
type UnifiedAskSearchSurfaceFrameRenderProps = {
    renderFrame: RenderUnifiedSurface
    setSearchScrolled: (isScrolled: boolean) => void
}
export type UnifiedAskSearchSurfaceFrameProps = {
    children: (props: UnifiedAskSearchSurfaceFrameRenderProps) => ReactNode
    showComposerRail?: boolean
    isTopBarFadeActive?: boolean
    /** 'bottom' docks the bar at the bottom edge and lifts it above the on-screen keyboard. */
    barPlacement?: 'top' | 'bottom'
}
export const UnifiedAskSearchSurfaceFrame = ({
    children,
    showComposerRail = false,
    isTopBarFadeActive,
    barPlacement = 'top',
}: UnifiedAskSearchSurfaceFrameProps) => {
    const { logic, state } = useLogic({
        LogicClass: UnifiedAskSearchSurfaceFrameLogic,
        deps: {},
    })
    const { setSearchScrolled } = logic
    const isBarAtBottom = barPlacement === 'bottom'
    const shouldShowTopBarFade = isTopBarFadeActive ?? state.isSearchScrolled
    const frameStyle = {
        '--memex-unified-ask-search-header-height': '54px',
        '--memex-ai-chat-content-top-offset':
            'calc(var(--memex-unified-ask-search-header-height) - 5px)',
        '--memex-search-results-top-offset': isBarAtBottom
            ? 'calc(65px + env(safe-area-inset-top, 0px))'
            : 'calc(var(--memex-unified-ask-search-header-height) + 5px)',
        ...(isBarAtBottom
            ? {
                  '--memex-search-results-bottom-offset': isNativeAppShell()
                      ? 'calc(72px + var(--memex-native-safe-area-inset-bottom, 0px))'
                      : 'calc(72px + env(safe-area-inset-bottom, 0px))',
              }
            : {}),
    } as CSSProperties
    const topBarSafeBottom = isNativeAppShell()
        ? state.keyboardInset > 0
            ? '0px'
            : 'var(--memex-native-safe-area-inset-bottom, 0px)'
        : 'env(safe-area-inset-bottom, 0px)'
    const renderFrame: RenderUnifiedSurface = ({
        topBar,
        composer,
        content,
    }) => (
        <div
            data-testid={'unified-ask-search-surface-frame'}
            className="relative h-full min-h-0 w-full flex flex-col overflow-hidden"
            style={frameStyle}
        >
            <>
                <div
                    data-testid={'unified-ask-search-top-bar-rail'}
                    className={cn(
                        'absolute inset-x-0 z-30 shrink-0 w-full box-border px-3 min-h-0 pointer-events-none',
                        isBarAtBottom
                            ? 'pt-2 pb-2'
                            : 'top-0 h-(--memex-unified-ask-search-header-height) pb-2',
                    )}
                    style={
                        isBarAtBottom
                            ? ({
                                  bottom: `${state.keyboardInset}px`,
                                  '--memex-top-bar-safe-bottom':
                                      topBarSafeBottom,
                              } as CSSProperties)
                            : undefined
                    }
                >
                    <>
                        {isBarAtBottom && (
                            <div
                                aria-hidden="true"
                                className="pointer-events-none absolute inset-0 bg-linear-to-t from-background to-transparent"
                            />
                        )}
                        <div
                            className={cn(
                                'peer relative z-1 w-full min-w-0 pointer-events-auto',
                                undefined,
                            )}
                        >
                            {topBar}
                        </div>
                        {isBarAtBottom && (
                            <div
                                aria-hidden="true"
                                className="h-(--memex-top-bar-safe-bottom)"
                            />
                        )}
                        {!isBarAtBottom && (
                            <div
                                aria-hidden="true"
                                className={cn(
                                    'pointer-events-none absolute inset-x-0 top-0 -bottom-10 bg-linear-to-b from-background from-40% to-transparent motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out peer-empty:opacity-0',
                                    shouldShowTopBarFade
                                        ? 'opacity-100'
                                        : 'opacity-0',
                                )}
                            />
                        )}
                    </>
                </div>
                {/* A surface without its own top bar, such as the AI chat under the phone dashboard header, fades its content at the top edge like a bottom-docked bar does. */}
                {(isBarAtBottom || topBar == null) && (
                    <div
                        aria-hidden="true"
                        className={cn(
                            'pointer-events-none absolute inset-x-0 top-0 z-30 h-8 bg-linear-to-b from-background to-transparent motion-safe:transition-opacity motion-safe:duration-150 motion-safe:ease-out',
                            shouldShowTopBarFade ? 'opacity-100' : 'opacity-0',
                        )}
                    />
                )}
                {/* Content scrolling under the Android navigation buttons fades out behind them; the inset is 0 everywhere else. */}
                {isBarAtBottom &&
                    isNativeAppShell() &&
                    state.keyboardInset === 0 && (
                        <div
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-x-0 bottom-0 z-30 h-(--memex-native-safe-area-inset-bottom) bg-linear-to-t from-background from-60% to-transparent"
                        />
                    )}
                {showComposerRail && (
                    <div
                        data-testid={'unified-ask-search-composer-rail'}
                        className={cn(
                            'absolute top-(--memex-search-results-top-offset) inset-x-0 z-20 w-full flex justify-center box-border pointer-events-none',
                            undefined,
                        )}
                    >
                        <>
                            <div
                                className={cn(
                                    'relative w-full max-w-150 mx-auto pointer-events-auto',
                                    undefined,
                                )}
                            >
                                {composer}
                            </div>
                        </>
                    </div>
                )}
                <div
                    data-testid={'unified-ask-search-content-pane'}
                    className={cn(
                        'flex-auto min-h-0 w-full flex overflow-hidden',
                        undefined,
                    )}
                >
                    {content}
                </div>
            </>
        </div>
    )
    return children({ renderFrame, setSearchScrolled })
}
