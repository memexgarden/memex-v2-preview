import { TimedActionLabel } from './timed-action-label'
import { observePlayerButtonWrapper } from './observe-player-button-wrapper'
import { useEffect, type CSSProperties } from 'react'
import { observeResize } from '@/features/core/logic/observe-resize'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Slider } from '@/features/core/ui/coss/slider'
import { Toolbar } from '@/features/core/ui/coss/toolbar'
import { getYoutubeActionTimes } from './youtube-action-times'

import {
    Collapsible,
    CollapsiblePanel,
} from '@/features/core/ui/coss/collapsible'
import { createOverlayEnvironmentPortal } from '@/features/core/ui/components/overlay'
import { Button as ButtonComponent } from '@/features/core/ui/coss/button'
import { OnboardingStepHighlight } from '@/features/onboarding/ui/step-highlight'

import type { ContentScriptGlobalUILogic } from '@/features/global-ui-state/ui/content-script-logic'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import Icon from '@/features/icons/icon'
import { getInjectionShadowRoot } from '../host-shadow-root'
import {
    ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP,
    isLandingYoutubeDemoInjectionSurface,
    MAX_PLAYBACK_SPEED,
    MIN_PLAYBACK_SPEED,
    PLAYBACK_SPEED_STEP,
    YouTubeInjectionLogic,
} from './youtube-injection-logic'
import { YouTubeInjectionViewLogic } from './youtube-injection-view-logic'

import type { ViewerYoutubeToolMode } from '@/features/content-viewer/types'
import { resolveCurrentContentEntity } from '@/ui-scripts/content-entity-cache'
import { getNativeTitle } from '@/utils/native-title'
import { getContentEntityReferenceIds } from '@app/common/features/page-interactions/types'
import { useThemeState } from '@/features/ui-theme/provider'
import { VideoRangeSelector } from '../video-range-selector'

import { KeyDisplay } from '@/features/core/ui/components/key-display'

import type { SidebarRuntimeRenderMode } from '@/features/in-page-ui/sidebar-runtime/types'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    BookOpenIcon,
    CameraIcon,
    ClockIcon,
    GaugeIcon,
    HeartIcon,
    MinusIcon,
    PlusIcon,
    ScrollTextIcon,
} from '@/features/icons'

const DESKTOP_READER_SNAPSHOT_TOOLTIP =
    'install the browser extension to create snapshots of videos'

export interface Props {
    compactReader?: boolean
    renderMode?: SidebarRuntimeRenderMode
    showTutorialActionBarFrame?: boolean
    initialToolMode?: ViewerYoutubeToolMode
    contextOverride?: ExtUIContextType<ContentScriptGlobalUILogic>
    viewerActionBarMountPoint?: HTMLElement | null
    viewerSourceUrl?: string
}

export const YouTubeInjection = (props: Props) => {
    if (props.contextOverride) {
        return (
            <YouTubeInjectionContent
                {...props}
                context={props.contextOverride}
            />
        )
    }

    return <YouTubeInjectionWithDefaultContext {...props} />
}

const YouTubeInjectionWithDefaultContext = (props: Props) => {
    const context = useUIContext<ContentScriptGlobalUILogic>()
    return <YouTubeInjectionContent {...props} context={context} />
}

const YouTubeInjectionContent = (
    props: Props & {
        context: ExtUIContextType<ContentScriptGlobalUILogic>
    },
) => {
    const context = props.context
    const { isDark } = useThemeState()
    const { logic, state } = useLogic({
        LogicClass: YouTubeInjectionLogic,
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
            viewerActionBarMountPoint: props.viewerActionBarMountPoint ?? null,
            viewerSourceUrl: props.viewerSourceUrl,
        },
    })
    const injectionShadowRoot = state.mountPoint
        ? getInjectionShadowRoot(state.mountPoint)
        : undefined
    const globalLogic = context.globalLogic
    const globalState = useLogicState(globalLogic)
    const loadState = globalState.loadState
    const csLoadState = globalState.csLoadState
    const isTutorialDomain = globalState.isTutorialDomain
    const deviceInfo = globalState.deviceInfo
    const currentContentEntityType =
        resolveCurrentContentEntity(globalState)?.type
    const isCurrentContentEntitySaved = (() => {
        const entity = resolveCurrentContentEntity(globalState)
        if (entity == null) {
            return false
        }
        return (
            globalState.optimisticSavedContentEntityIds.has(entity.id) ||
            entity.unsaved !== true ||
            (entity.tag_ids != null && entity.tag_ids.length > 0) ||
            getContentEntityReferenceIds(
                globalState.referencesByContentEntityId[entity.id]
                    ?.contentEntityIds,
            ).some(
                (id) => globalState.contentEntities[id]?.type === 'annotation',
            )
        )
    })()
    const viewerYoutubeInjectionIntegration = state.viewerIntegration
    const viewerOwnerDocument =
        props.viewerActionBarMountPoint?.ownerDocument ??
        viewerYoutubeInjectionIntegration?.ownerDocument
    const isViewerYoutubeInjection =
        viewerYoutubeInjectionIntegration != null ||
        props.viewerActionBarMountPoint != null
    const isYoutubeContentEntity =
        currentContentEntityType === 'youtube' ||
        currentContentEntityType === 'youtubeShorts'
    const isSaved = state.hasLocalSaveFeedback || isCurrentContentEntitySaved
    const isLandingYoutubeDemo =
        typeof window !== 'undefined' && isLandingYoutubeDemoInjectionSurface()
    const isYoutubeInjectionSurface =
        state.isYoutubePage === true ||
        state.hasVideoPlayer === true ||
        isLandingYoutubeDemo ||
        isViewerYoutubeInjection ||
        isTutorialDomain === true
    const isContentScriptReady =
        state.hasVideoPlayer === true ||
        isViewerYoutubeInjection ||
        isLandingYoutubeDemo ||
        csLoadState === 'success'
    const isYoutubeContentReady =
        isYoutubeInjectionSurface &&
        isContentScriptReady &&
        (isYoutubeContentEntity ||
            state.hasVideoPlayer === true ||
            isViewerYoutubeInjection ||
            isLandingYoutubeDemo)
    const isMemexUIReady = isYoutubeContentReady && loadState === 'success'
    const isLandingPageDemo =
        isLandingYoutubeDemo ||
        (typeof window !== 'undefined' &&
            (window as Window & { __memex_lp_injected?: boolean })
                .__memex_lp_injected === true)
    const isMobileInjection =
        deviceInfo?.isMobileAppWebView === true
            ? deviceInfo.presentation === 'touch'
            : props.renderMode === 'mobile-browser' ||
              deviceInfo?.isMobilePreview === true
    const { logic: viewLogic, state: viewState } = useLogic({
        LogicClass: YouTubeInjectionViewLogic,
        deps: { injectionIdentity: logic.viewIdentity },
        inputs: {
            isMemexUIReady,
            syncMountPoints: logic.syncMountPoints,
            openTranscriptInSidebar: logic.openTranscriptInSidebar,
            summarizeVideo: logic.summarizeVideo,
            isMobileInjection,
            initialToolMode: props.initialToolMode,
        },
    })
    const { containerRef, actionBarFrameRef, actionBarRef } = viewLogic
    const { actionBarZoom, mobileShellHeight } = viewState
    const shouldRenderYoutubeInjectionUI = isMobileInjection
        ? isYoutubeContentReady
        : isMemexUIReady
    const isToolModeInjection = props.initialToolMode != null
    const isEmbedAddNoteDisabled =
        (isViewerYoutubeInjection || isLandingPageDemo) &&
        !state.hasVideoStarted
    const mobileActionButtonType = (isActive: boolean) =>
        isActive ? 'default' : 'ghost'
    const transcriptActionButtonType = mobileActionButtonType(false)

    const actionBarFollowsYoutubeTheme =
        globalState.colorThemePreference == null ||
        globalState.colorThemePreference === 'system'
    const isOnYoutubePage = !isViewerYoutubeInjection && !isLandingPageDemo

    // Effect: "dark" class on the injected mount points in the host page, kept in step with the Memex theme or YouTube's own `dark` attribute. The player button always sits on YouTube's dark player controls, so it always gets the dark theme.
    useEffect(() => {
        const actionBarTargets = [
            state.mountPoint,
            state.mobileSpeedControlAnchor,
        ].filter((target): target is HTMLElement => target != null)
        state.playerButtonMountPoint?.classList.add('dark')
        const youtubeRoot = actionBarTargets[0]?.ownerDocument.documentElement
        const syncTheme = () => {
            const isYoutubeDark = isOnYoutubePage
                ? (youtubeRoot?.hasAttribute('dark') ?? false)
                : isDark
            for (const target of actionBarTargets) {
                target.classList.toggle(
                    'dark',
                    actionBarFollowsYoutubeTheme ? isYoutubeDark : isDark,
                )
            }
        }
        syncTheme()
        if (!isOnYoutubePage || !youtubeRoot) {
            return
        }
        const observer = new MutationObserver(syncTheme)
        observer.observe(youtubeRoot, { attributeFilter: ['dark'] })
        return () => observer.disconnect()
    }, [
        state.mobileSpeedControlAnchor,
        state.mountPoint,
        state.playerButtonMountPoint,
        isDark,
        actionBarFollowsYoutubeTheme,
        isOnYoutubePage,
    ])

    const formatPlaybackSpeed = (speed: number) =>
        Number.isInteger(speed)
            ? speed.toString()
            : speed.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')

    // Effect: viewport listeners and animation frames that measure the mobile shell height below the injected UI.
    useEffect(() => {
        if (
            !isMobileInjection ||
            !state.isInterfaceVisible ||
            !state.mountPoint
        ) {
            return
        }

        const container = containerRef.current
        if (!container) {
            return
        }

        let animationFrame: number | null = null

        const measure = () => {
            if (animationFrame != null) {
                window.cancelAnimationFrame(animationFrame)
            }

            animationFrame = window.requestAnimationFrame(() => {
                const viewportHeight =
                    window.visualViewport?.height ?? window.innerHeight
                const top = Math.max(0, container.getBoundingClientRect().top)
                const nextHeight = Math.max(240, viewportHeight - top)

                if (
                    viewLogic.state.mobileShellHeight == null ||
                    Math.abs(viewLogic.state.mobileShellHeight - nextHeight) >=
                        1
                )
                    viewLogic.setMobileShellHeight(nextHeight)
            })
        }

        measure()

        const visualViewport = window.visualViewport
        visualViewport?.addEventListener('resize', measure)
        visualViewport?.addEventListener('scroll', measure)
        window.addEventListener('resize', measure)
        window.addEventListener('orientationchange', measure)
        window.addEventListener('scroll', measure, { passive: true })

        return () => {
            if (animationFrame != null) {
                window.cancelAnimationFrame(animationFrame)
            }
            visualViewport?.removeEventListener('resize', measure)
            visualViewport?.removeEventListener('scroll', measure)
            window.removeEventListener('resize', measure)
            window.removeEventListener('orientationchange', measure)
            window.removeEventListener('scroll', measure)
        }
    }, [
        containerRef,
        isMobileInjection,
        state.isInterfaceVisible,
        state.mountPoint,
        viewLogic,
    ])

    // Effect: resize observer and animation frames that fit the mobile action bar's zoom to the width of its host page mount point.
    useEffect(() => {
        if (!isMobileInjection) {
            return
        }

        const frame = actionBarFrameRef.current
        const actionBar = actionBarRef.current
        const mountPoint = state.mountPoint
        if (!frame || !actionBar || !mountPoint) {
            return
        }
        const widthReference = mountPoint.parentElement ?? mountPoint

        let animationFrame: number | null = null
        const controller = new AbortController()

        const getAvailableWidth = () => {
            const candidateWidths = [
                widthReference.getBoundingClientRect().width,
                widthReference.clientWidth,
                mountPoint.getBoundingClientRect().width,
                mountPoint.clientWidth,
                containerRef.current?.getBoundingClientRect().width ?? 0,
            ].filter((width) => width > 0)

            if (candidateWidths.length === 0) {
                return (
                    window.visualViewport?.width ??
                    document.documentElement.clientWidth ??
                    window.innerWidth
                )
            }

            return Math.max(...candidateWidths)
        }

        const measure = () => {
            if (controller.signal.aborted) {
                return
            }
            if (animationFrame != null) {
                window.cancelAnimationFrame(animationFrame)
            }

            animationFrame = window.requestAnimationFrame(() => {
                const availableWidth = getAvailableWidth()
                if (availableWidth <= 0) {
                    return
                }

                const previousZoom = frame.style.getPropertyValue(
                    '--memex-youtube-action-bar-zoom',
                )
                frame.style.setProperty('--memex-youtube-action-bar-zoom', '1')
                const requiredWidth = actionBar.scrollWidth

                if (previousZoom) {
                    frame.style.setProperty(
                        '--memex-youtube-action-bar-zoom',
                        previousZoom,
                    )
                } else {
                    frame.style.removeProperty(
                        '--memex-youtube-action-bar-zoom',
                    )
                }

                const nextZoom =
                    requiredWidth > 0
                        ? Math.min(1, availableWidth / requiredWidth)
                        : 1

                if (Math.abs(viewLogic.state.actionBarZoom - nextZoom) >= 0.005)
                    viewLogic.setActionBarZoom(nextZoom)
            })
        }

        measure()

        const fontReady = document.fonts?.ready
        void fontReady?.then(measure)

        const unobserveResize = observeResize(
            [widthReference, mountPoint, actionBar],
            measure,
        )

        return () => {
            controller.abort()
            if (animationFrame != null) {
                window.cancelAnimationFrame(animationFrame)
            }
            unobserveResize()
        }
    }, [
        actionBarFrameRef,
        actionBarRef,
        containerRef,
        isMobileInjection,
        // oxlint-disable-next-line react/exhaustive-effect-dependencies -- these states change the width of the action bar
        isSaved,
        state.loadTranscriptState,
        state.mountPoint,
        state.takeSnapshotLoadState,
        viewLogic,
    ])

    const actionTooltipPortalRoot =
        state.mountPoint ?? viewerOwnerDocument?.body
    const rangeSelector = (
        <VideoRangeSelector
            compactReader={props.compactReader}
            onChange={logic.updateRange}
            onSeek={logic.jumpToTime}
            selection={state.timelineSelection}
            portalContainer={injectionShadowRoot}
            videoDuration={state.videoDuration}
            videoTime={state.videoTime}
        />
    )
    const speedControl = (
        <div
            className={cn(
                `min-h-12 box-border flex items-center gap-2 py-2 px-4 bg-background ${(isMobileInjection ? 'mobile' : 'popout') === 'mobile' ? 'border-b' : 'border-b-0'}`,
            )}
        >
            <ButtonComponent
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label={'Decrease speed'}
                onClick={() =>
                    logic.setPlaybackSpeed(
                        state.playbackSpeed - PLAYBACK_SPEED_STEP,
                    )
                }
                disabled={state.playbackSpeed <= MIN_PLAYBACK_SPEED}
            >
                {<MinusIcon size="16px" className="shrink-0" />}
            </ButtonComponent>
            <Slider
                min={MIN_PLAYBACK_SPEED}
                max={MAX_PLAYBACK_SPEED}
                step={PLAYBACK_SPEED_STEP}
                value={state.playbackSpeed}
                onValueChange={(value) =>
                    logic.setPlaybackSpeed(
                        typeof value === 'number' ? value : value[0],
                    )
                }
                className="flex-1 w-full min-w-0"
            ></Slider>
            <ButtonComponent
                variant="ghost"
                size="icon-sm"
                className="shrink-0"
                aria-label={'Increase speed'}
                onClick={() =>
                    logic.setPlaybackSpeed(
                        state.playbackSpeed + PLAYBACK_SPEED_STEP,
                    )
                }
                disabled={state.playbackSpeed >= MAX_PLAYBACK_SPEED}
            >
                {<PlusIcon size="16px" className="shrink-0" />}
            </ButtonComponent>
            <span className="w-10.5 min-w-10.5 shrink-0 text-xs font-semibold text-muted-foreground text-right">
                {formatPlaybackSpeed(state.playbackSpeed)}x
            </span>
        </div>
    )
    const transcriptButton = (
        <ButtonComponent
            variant={transcriptActionButtonType}
            className={isMobileInjection ? undefined : 'w-full min-w-0'}
            size={'sm'}
            onClick={() => logic.openTranscriptInSidebar()}
        >
            {
                <>
                    {<BookOpenIcon size="16px" className="shrink-0" />}
                    {'Transcript'}
                </>
            }
        </ButtonComponent>
    )

    const {
        currentTimestamp,
        noteTimestamp,
        addNoteTooltip,
        snapshotTooltip,
        summarizeScopeTooltip,
    } = getYoutubeActionTimes(state)
    const summarizeTooltip = (
        <>
            {summarizeScopeTooltip}
            <div
                className={
                    'inline-flex items-center justify-center gap-1.5 mt-1'
                }
            >
                <span>+</span>
                <KeyDisplay keys={['Shift']} />
                <span>to adjust prompt</span>
            </div>
        </>
    )
    const renderAddNoteAction = (label: string, isMobile: boolean) => {
        const button = (
            <LazyTooltip
                render={
                    <span
                        className={
                            isMobile ? 'inline-flex' : 'flex w-full min-w-0'
                        }
                    />
                }
                portalContainer={actionTooltipPortalRoot}
                side="bottom"
                align="center"
                sideOffset={4}
                content={isEmbedAddNoteDisabled ? undefined : addNoteTooltip}
            >
                <ButtonComponent
                    variant="ghost"
                    className={isMobile ? undefined : 'w-full min-w-0'}
                    size={'sm'}
                    onClick={(event) =>
                        logic.createAnnotation({
                            shiftKey: event.shiftKey,
                        })
                    }
                    disabled={isEmbedAddNoteDisabled}
                >
                    <ClockIcon size="16px" className="shrink-0" />
                    <span className="truncate">{label}</span>
                    <span className="shrink-0 tabular-nums">
                        {noteTimestamp}
                    </span>
                </ButtonComponent>
            </LazyTooltip>
        )

        if (!isEmbedAddNoteDisabled) {
            return button
        }

        return (
            <LazyTooltip
                render={<span className={'flex w-full'}>{button}</span>}
                portalContainer={actionTooltipPortalRoot}
                side="bottom"
                align="center"
                sideOffset={4}
                content={ADD_NOTE_BEFORE_PLAYBACK_TOOLTIP}
            />
        )
    }
    const renderDesktopSnapshotAction = () => {
        const button = (
            <LazyTooltip
                render={<span className="flex w-full min-w-0" />}
                portalContainer={actionTooltipPortalRoot}
                side="bottom"
                align="center"
                sideOffset={4}
                content={isViewerYoutubeInjection ? undefined : snapshotTooltip}
            >
                <ButtonComponent
                    variant="ghost"
                    size="sm"
                    className="group/timed-action w-full min-w-0"
                    onClick={() => logic.takeSnapshot()}
                    loading={state.takeSnapshotLoadState === 'running'}
                    disabled={isViewerYoutubeInjection}
                >
                    {
                        <>
                            {<CameraIcon size="16px" className="shrink-0" />}
                            <TimedActionLabel
                                label="Snapshot"
                                timestamp={currentTimestamp}
                            />
                        </>
                    }
                </ButtonComponent>
            </LazyTooltip>
        )

        if (!isViewerYoutubeInjection) {
            return button
        }

        return (
            <LazyTooltip
                render={button}
                portalContainer={actionTooltipPortalRoot}
                side="bottom"
                align="center"
                sideOffset={4}
                content={DESKTOP_READER_SNAPSHOT_TOOLTIP}
            />
        )
    }

    if (props.compactReader) {
        return state.mountPoint
            ? createOverlayEnvironmentPortal(
                  rangeSelector,
                  getInjectionShadowRoot(state.mountPoint),
              )
            : null
    }

    return (
        <>
            <>
                <PlayerButtonWrapperStyle
                    mountPoint={state.playerButtonMountPoint}
                />
                {shouldRenderYoutubeInjectionUI &&
                    state.mountPoint &&
                    state.isInterfaceVisible &&
                    createOverlayEnvironmentPortal(
                        <div
                            ref={containerRef}
                            dir="ltr"
                            onPointerEnter={() =>
                                viewLogic.setTimelineHovered(true)
                            }
                            onPointerLeave={() =>
                                viewLogic.setTimelineHovered(false)
                            }
                            onFocus={viewLogic.handleTimelineFocus}
                            onBlur={viewLogic.handleTimelineBlur}
                            style={
                                mobileShellHeight == null
                                    ? undefined
                                    : ({
                                          '--memex-youtube-mobile-shell-height': `${mobileShellHeight}px`,
                                      } as CSSProperties & {
                                          '--memex-youtube-mobile-shell-height': string
                                      })
                            }
                            className={cn(
                                `w-full min-h-0 flex flex-col overflow-hidden text-foreground ${isLandingPageDemo || isMobileInjection ? 'my-0 h-full' : 'my-3 h-auto'} ${isMobileInjection ? 'max-h-full bg-background' : 'max-h-none'}`,
                                undefined,
                            )}
                        >
                            {isMobileInjection && (
                                <div className="flex-none bg-muted">
                                    {rangeSelector}
                                </div>
                            )}
                            <div
                                ref={actionBarFrameRef}
                                style={
                                    {
                                        '--memex-youtube-action-bar-zoom':
                                            actionBarZoom,
                                    } as CSSProperties & {
                                        '--memex-youtube-action-bar-zoom': number
                                    }
                                }
                                className={cn(
                                    `relative flex-none w-full box-border self-stretch  ${isMobileInjection ? 'overflow-hidden @container max-h-15 border-b-0' : 'overflow-visible @container max-h-none'} `,
                                    undefined,
                                )}
                            >
                                <Toolbar
                                    ref={actionBarRef}
                                    style={
                                        isMobileInjection
                                            ? {
                                                  zoom: 'var(--memex-youtube-action-bar-zoom, 1)',
                                              }
                                            : undefined
                                    }
                                    className={
                                        isMobileInjection
                                            ? 'box-border w-full max-h-15 overflow-hidden origin-top-left'
                                            : undefined
                                    }
                                >
                                    {isMobileInjection ? (
                                        <div className="m-1 flex flex-1 items-center">
                                            <div className="flex-auto min-w-fit flex">
                                                {renderAddNoteAction(
                                                    'Note',
                                                    true,
                                                )}
                                            </div>

                                            <div className="flex-auto min-w-fit flex">
                                                <LazyTooltip
                                                    render={
                                                        <ButtonComponent
                                                            variant={mobileActionButtonType(
                                                                state.takeSnapshotLoadState ===
                                                                    'running',
                                                            )}
                                                            size={'sm'}
                                                            onClick={() =>
                                                                logic.takeSnapshot()
                                                            }
                                                            loading={
                                                                state.takeSnapshotLoadState ===
                                                                'running'
                                                            }
                                                        >
                                                            {
                                                                <>
                                                                    {
                                                                        <CameraIcon
                                                                            size="16px"
                                                                            className="shrink-0"
                                                                        />
                                                                    }
                                                                    {'Snapshot'}
                                                                </>
                                                            }
                                                        </ButtonComponent>
                                                    }
                                                    portalContainer={
                                                        actionTooltipPortalRoot
                                                    }
                                                    side="bottom"
                                                    align="center"
                                                    sideOffset={4}
                                                    content={snapshotTooltip}
                                                />
                                            </div>

                                            <div className="flex-auto min-w-fit flex">
                                                <LazyTooltip
                                                    render={
                                                        <ButtonComponent
                                                            variant={mobileActionButtonType(
                                                                false,
                                                            )}
                                                            size={'sm'}
                                                            onClick={(event) =>
                                                                logic.summarizeVideo(
                                                                    {
                                                                        adjustPrompt:
                                                                            event.shiftKey,
                                                                    },
                                                                )
                                                            }
                                                        >
                                                            {
                                                                <>
                                                                    {
                                                                        <ScrollTextIcon
                                                                            size="16px"
                                                                            className="shrink-0"
                                                                        />
                                                                    }
                                                                    {
                                                                        'Summarize'
                                                                    }
                                                                </>
                                                            }
                                                        </ButtonComponent>
                                                    }
                                                    portalContainer={
                                                        actionTooltipPortalRoot
                                                    }
                                                    side="bottom"
                                                    align="center"
                                                    sideOffset={4}
                                                    content={summarizeTooltip}
                                                />
                                            </div>

                                            <div className="flex-auto min-w-fit flex">
                                                {transcriptButton}
                                            </div>
                                        </div>
                                    ) : (
                                        <div
                                            className={cn(
                                                'grid min-w-0 flex-1 grid-cols-3 items-center gap-1',
                                                isToolModeInjection ||
                                                    isViewerYoutubeInjection
                                                    ? '@xl:grid-cols-5'
                                                    : '@xl:grid-cols-6',
                                            )}
                                        >
                                            {!isToolModeInjection &&
                                                !isViewerYoutubeInjection && (
                                                    <div
                                                        className={
                                                            'flex min-w-0'
                                                        }
                                                    >
                                                        <ButtonComponent
                                                            variant="ghost"
                                                            className="w-full min-w-0"
                                                            size={'sm'}
                                                            onClick={() =>
                                                                logic.saveVideo()
                                                            }
                                                            aria-pressed={
                                                                isSaved
                                                            }
                                                        >
                                                            {
                                                                <>
                                                                    {isSaved ? (
                                                                        <HeartIcon
                                                                            size="16px"
                                                                            className="shrink-0"
                                                                            fill="currentColor"
                                                                        />
                                                                    ) : (
                                                                        <HeartIcon
                                                                            size="16px"
                                                                            className="shrink-0"
                                                                        />
                                                                    )}
                                                                    {isSaved
                                                                        ? 'Saved'
                                                                        : 'Save Video'}
                                                                </>
                                                            }
                                                        </ButtonComponent>
                                                    </div>
                                                )}

                                            <div className={'flex min-w-0'}>
                                                {renderDesktopSnapshotAction()}
                                            </div>

                                            <div className={'flex min-w-0'}>
                                                {renderAddNoteAction(
                                                    'Add Note',
                                                    false,
                                                )}
                                            </div>

                                            <div className={'flex min-w-0'}>
                                                <OnboardingStepHighlight
                                                    substepIds={[
                                                        'summarize-youtube',
                                                    ]}
                                                    className={cn(
                                                        'w-full',
                                                        undefined,
                                                    )}
                                                >
                                                    <LazyTooltip
                                                        render={
                                                            <ButtonComponent
                                                                variant="ghost"
                                                                className="group/timed-action w-full min-w-0"
                                                                size={'sm'}
                                                                data-action-id="youtube-summarize"
                                                                onClick={(
                                                                    event,
                                                                ) =>
                                                                    logic.summarizeVideo(
                                                                        {
                                                                            adjustPrompt:
                                                                                event.shiftKey,
                                                                        },
                                                                    )
                                                                }
                                                            >
                                                                {
                                                                    <>
                                                                        {
                                                                            <ScrollTextIcon
                                                                                size="16px"
                                                                                className="shrink-0"
                                                                            />
                                                                        }
                                                                        <TimedActionLabel
                                                                            label="Summarize"
                                                                            timestamp={
                                                                                currentTimestamp
                                                                            }
                                                                        />
                                                                    </>
                                                                }
                                                            </ButtonComponent>
                                                        }
                                                        portalContainer={
                                                            actionTooltipPortalRoot
                                                        }
                                                        side="bottom"
                                                        align="center"
                                                        sideOffset={4}
                                                        content={
                                                            summarizeTooltip
                                                        }
                                                    />
                                                </OnboardingStepHighlight>
                                            </div>

                                            <div className={'flex min-w-0'}>
                                                {transcriptButton}
                                            </div>

                                            <div
                                                className="group relative flex min-w-0"
                                                data-pinned={
                                                    viewState.speedControlsPinned ||
                                                    undefined
                                                }
                                            >
                                                <ButtonComponent
                                                    variant="ghost"
                                                    size="sm"
                                                    className="w-full min-w-0"
                                                    aria-label={`Playback speed: ${formatPlaybackSpeed(state.playbackSpeed)} times`}
                                                    aria-pressed={
                                                        viewState.speedControlsPinned
                                                    }
                                                    onClick={
                                                        viewLogic.toggleSpeedControls
                                                    }
                                                >
                                                    <GaugeIcon
                                                        size="16px"
                                                        className="shrink-0"
                                                    />
                                                    <span className="group-hover:hidden group-focus-within:hidden group-data-pinned:hidden">
                                                        {state.playbackSpeed ===
                                                        1
                                                            ? 'Speed'
                                                            : `${formatPlaybackSpeed(state.playbackSpeed)}×`}
                                                    </span>
                                                    <span className="hidden tabular-nums group-hover:inline group-focus-within:inline group-data-pinned:inline">
                                                        {formatPlaybackSpeed(
                                                            state.playbackSpeed,
                                                        )}
                                                        ×
                                                    </span>
                                                </ButtonComponent>
                                                <div className="pointer-events-none absolute inset-0 flex items-center justify-between opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 group-data-pinned:opacity-100 motion-reduce:transition-none">
                                                    <ButtonComponent
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        className="group-hover:pointer-events-auto group-focus-within:pointer-events-auto group-data-pinned:pointer-events-auto"
                                                        aria-label="Decrease speed"
                                                        onClick={() =>
                                                            logic.setPlaybackSpeed(
                                                                state.playbackSpeed -
                                                                    PLAYBACK_SPEED_STEP,
                                                            )
                                                        }
                                                        disabled={
                                                            state.playbackSpeed <=
                                                            MIN_PLAYBACK_SPEED
                                                        }
                                                    >
                                                        <MinusIcon
                                                            size="16px"
                                                            className="shrink-0"
                                                        />
                                                    </ButtonComponent>
                                                    <ButtonComponent
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        className="group-hover:pointer-events-auto group-focus-within:pointer-events-auto group-data-pinned:pointer-events-auto"
                                                        aria-label="Increase speed"
                                                        onClick={() =>
                                                            logic.setPlaybackSpeed(
                                                                state.playbackSpeed +
                                                                    PLAYBACK_SPEED_STEP,
                                                            )
                                                        }
                                                        disabled={
                                                            state.playbackSpeed >=
                                                            MAX_PLAYBACK_SPEED
                                                        }
                                                    >
                                                        <PlusIcon
                                                            size="16px"
                                                            className="shrink-0"
                                                        />
                                                    </ButtonComponent>
                                                </div>
                                            </div>
                                            <Collapsible
                                                open={
                                                    isViewerYoutubeInjection ||
                                                    viewState.timelineOpen
                                                }
                                                className="contents"
                                            >
                                                <CollapsiblePanel className="col-span-full min-w-0 motion-reduce:transition-none">
                                                    {rangeSelector}
                                                </CollapsiblePanel>
                                            </Collapsible>
                                        </div>
                                    )}
                                </Toolbar>
                            </div>
                        </div>,
                        getInjectionShadowRoot(state.mountPoint),
                    )}
                {shouldRenderYoutubeInjectionUI &&
                    isMobileInjection &&
                    state.mobileSpeedControlAnchor &&
                    createOverlayEnvironmentPortal(
                        speedControl,
                        getInjectionShadowRoot(state.mobileSpeedControlAnchor),
                    )}
                {isMemexUIReady &&
                    state.playerButtonMountPoint &&
                    createOverlayEnvironmentPortal(
                        <PlayerButton
                            onClick={() => logic.toggleInterface()}
                        />,
                        getInjectionShadowRoot(state.playerButtonMountPoint),
                    )}
            </>
        </>
    )
}

const PlayerButton = ({ onClick }: { onClick: () => void }) => (
    <ButtonComponent
        title={getNativeTitle('Memex: Add Note')}
        aria-label="Memex: Add Note"
        variant="ghost"
        size="icon"
        className="ytp-button h-full align-top"
        onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            onClick()
        }}
    >
        <Icon icon="memexLogo" size="20px" />
    </ButtonComponent>
)

export function PlayerButtonWrapperStyle({
    mountPoint,
}: {
    mountPoint?: HTMLElement | null
}) {
    // Effect: MutationObserver on the YouTube player that hides the player button wrapper while the controls auto-hide.
    useEffect(() => {
        const wrapper = mountPoint?.parentElement
        if (!wrapper) return
        return observePlayerButtonWrapper(wrapper)
    }, [mountPoint])
    return null
}
