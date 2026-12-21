import { useSyncExternalStore, type MouseEvent } from 'react'
import {
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
} from '@/features/ui-environment/device-info'
import { createOverlayEnvironmentPortal } from '@/features/core/ui/components/overlay'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Spinner } from '@/features/core/ui/coss/spinner'

import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { SourceIcon } from '@/features/icons/source-icon'
import { RedditButtonLogic } from './reddit-button-logic'
import { RedditInjectionLogic } from './reddit-injection-logic'

import { HostPageThemeLogic } from '@/utils/theme'
import type { IconSource } from '@/features/icons/types'
import { ThemeProvider, useThemeState } from '@/features/ui-theme/provider'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import { CheckIcon } from '@/features/icons'

export interface Props {
    permalink: string
    container: HTMLElement
    isDark?: boolean
}

export const RedditButton = (props: Props) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const context = useUIContext()
    const { isDark: contextIsDark } = useThemeState()
    const { logic, state } = useLogic({
        LogicClass: RedditButtonLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: {
            events: context.events,
            uiCapabilities: context.uiCapabilities,
            shadowRoot: context.shadowRoot,
            permalink: props.permalink,
        },
    })

    const isDark = props.isDark ?? contextIsDark

    const shouldPulsate =
        typeof window !== 'undefined' &&
        (window.location.hostname.includes('memex.garden') ||
            window.location.hostname.includes('localhost'))

    const handleClick = (e: MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        logic.savePostViaInteraction()
    }

    const renderButton = () => {
        let icon: IconSource = 'memexLogoBlack'
        if (isDark) {
            icon = 'memexLogo'
        } else {
            icon = 'memexLogoBlack'
        }
        let tooltip = 'Save to Memex'
        let label = null
        let isDisabled = false
        const isLoading = state.loadState === 'running'

        if (state.loadState === 'success') {
            icon = CheckIcon
            tooltip = 'Saved to Memex!'
            isDisabled = true
        } else if (state.loadState === 'error') {
            label = 'error'
            tooltip = state.loadError || 'Error saving post'
        }

        const buttonContent = (
            <Button
                onClick={handleClick}
                aria-label={tooltip}
                disabled={isDisabled}
                variant="outline"
                size="sm"
                className={cn(
                    'h-8 relative',
                    isLoading && 'pointer-events-none',
                    shouldPulsate && '',
                )}
            >
                {
                    <>
                        {isLoading ? (
                            <Spinner className={'size-5'} />
                        ) : (
                            <SourceIcon
                                icon={icon}
                                size={'18px'}
                                originalImage={
                                    icon === 'memexLogo' ||
                                    icon === 'memexLogoBlack'
                                }
                            />
                        )}
                        {label && <span>{label}</span>}
                    </>
                }
            </Button>
        )

        return (
            <div
                className={
                    'inline-flex items-center justify-center mr-1 cursor-pointer'
                }
            >
                <LazyTooltip
                    render={buttonContent}
                    disabled={!tooltipDeviceInfo.shouldUseHoverInteractions}
                    disableHoverablePopup
                    delay={0}
                    placement={'top'}
                    offset={4}
                    content={tooltip}
                />
            </div>
        )
    }

    return (
        <ThemeProvider
            theme={isDark ? 'dark' : 'light'}
            cssVariableTarget={props.container}
        >
            {renderButton()}
        </ThemeProvider>
    )
}

export const RedditInjection = () => {
    const context = useUIContext()
    const { state: hostPageThemeState } = useLogic({
        LogicClass: HostPageThemeLogic,
        deps: {},
    })
    const hostPageTheme = hostPageThemeState.theme
    const { state } = useLogic({
        LogicClass: RedditInjectionLogic,
        deps: {
            services: context.services,
            globalLogic: context.globalLogic,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: {
            events: context.events,
            uiCapabilities: context.uiCapabilities,
            shadowRoot: context.shadowRoot,
        },
    })

    const isDark =
        hostPageTheme === 'unknown' ? undefined : hostPageTheme === 'dark'

    return (
        <>
            {state.posts.map((post) =>
                createOverlayEnvironmentPortal(
                    <RedditButton
                        permalink={post.permalink}
                        container={post.container}
                        isDark={isDark}
                    />,
                    post.container.shadowRoot!,
                ),
            )}
        </>
    )
}
