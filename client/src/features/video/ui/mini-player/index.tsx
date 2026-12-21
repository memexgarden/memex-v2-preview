import { Card } from '@/features/core/ui/coss/card'
import { useSyncExternalStore, type FC } from 'react'
import {
    subscribeToBrowserDeviceInfo,
    getBrowserDeviceInfoSnapshot,
    getDefaultBrowserDeviceInfo,
} from '@/features/core/ui/browser-device-info'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'

import { Rnd } from 'react-rnd'

import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import {
    MINI_PLAYER_HEADER_HEIGHT_PX,
    VideoMiniPlayerLogic,
} from './video-mini-player-logic'
import { LazyTooltip } from '@/features/core/ui/components/lazy-tooltip'
import {
    AudioLinesIcon,
    ClockIcon,
    CommentIcon,
    GripVerticalIcon,
    XIcon,
} from '@/features/icons'

export interface VideoMiniPlayerProps {
    youtubeId: string
    startTime?: number
}

export const VideoMiniPlayer: FC<VideoMiniPlayerProps> = ({
    youtubeId,
    startTime,
}) => {
    const tooltipDeviceInfo = useSyncExternalStore(
        subscribeToBrowserDeviceInfo,
        getBrowserDeviceInfoSnapshot,
        getDefaultBrowserDeviceInfo,
    )

    const CLOSE_BUTTON_CLASS = 'mini-player-close-button'
    const ACTION_BUTTON_CLASS = 'mini-player-action-button'
    const context = useUIContext()
    const { logic, state } = useLogic({
        LogicClass: VideoMiniPlayerLogic,
        deps: {
            services: context.services,
            globalReader: context.globalLogic.reader,
            bgModules: context.bgModules,
            storage: context.storage,
        },
        inputs: {
            events: context.events,
            uiCapabilities: context.uiCapabilities,
            shadowRoot: context.shadowRoot,
            youtubeId,
            startTime,
        },
    })
    const { playerRef } = logic

    return (
        <Rnd
            size={{ width: state.size.width, height: state.size.height }}
            position={{ x: state.position.x, y: state.position.y }}
            onDragStop={(e, d) => {
                logic.setPosition(d.x, d.y)
            }}
            onResizeStop={(e, direction, ref, delta, position) => {
                logic.setSize(ref.offsetWidth, ref.offsetHeight)
                logic.setPosition(position.x, position.y)
            }}
            lockAspectRatio={16 / 9}
            lockAspectRatioExtraHeight={MINI_PLAYER_HEADER_HEIGHT_PX}
            minWidth={300}
            minHeight={
                Math.round((300 / 16) * 9) + MINI_PLAYER_HEADER_HEIGHT_PX
            }
            dragHandleClassName={'drag-handle'}
            cancel={`.${ACTION_BUTTON_CLASS}, .${CLOSE_BUTTON_CLASS}`}
            bounds={'window'}
            style={{ zIndex: 2147483647 }}
        >
            <Card className={'overflow-hidden w-full h-full'}>
                <div
                    className={cn(
                        'h-9 basis-9 shrink-0 flex items-center justify-between px-1.5 z-100 cursor-grab touch-none active:cursor-grabbing',
                        'drag-handle',
                    )}
                >
                    <Button
                        aria-label={'Drag mini player'}
                        variant="ghost"
                        size="icon-sm"
                        className={cn(
                            'min-w-0 touch-manipulation',
                            'drag-handle',
                        )}
                    >
                        <GripVerticalIcon className="shrink-0" />
                    </Button>
                    <div className={'flex items-center gap-1.5'}>
                        <LazyTooltip
                            delay={0}
                            closeDelay={0}
                            render={<span />}
                            disabled={
                                !tooltipDeviceInfo.shouldUseHoverInteractions
                            }
                            disableHoverablePopup
                            placement={'top'}
                            offset={4}
                            content={'Add timestamp to editor'}
                        >
                            <Button
                                aria-label={'Add timestamp to editor'}
                                disabled={state.addTimestampState === 'running'}
                                onClick={
                                    logic.addCurrentTimestampToLastActiveEditorForPlayer
                                }
                                variant="ghost"
                                size="icon-sm"
                                className={cn(
                                    'min-w-0 touch-manipulation',
                                    ACTION_BUTTON_CLASS,
                                )}
                            >
                                <ClockIcon className="shrink-0" />
                            </Button>
                        </LazyTooltip>
                        <LazyTooltip
                            delay={0}
                            closeDelay={0}
                            render={
                                <Button
                                    aria-label={'View Transcript'}
                                    onClick={logic.openTranscriptForPlayer}
                                    variant="ghost"
                                    size="icon-sm"
                                    className={cn(
                                        'min-w-0 touch-manipulation',
                                        ACTION_BUTTON_CLASS,
                                    )}
                                >
                                    <AudioLinesIcon className="shrink-0" />
                                </Button>
                            }
                            disabled={
                                !tooltipDeviceInfo.shouldUseHoverInteractions
                            }
                            disableHoverablePopup
                            placement={'top'}
                            offset={4}
                            content={'View Transcript'}
                        />
                        <LazyTooltip
                            delay={0}
                            closeDelay={0}
                            render={
                                <Button
                                    aria-label={'View Notes'}
                                    onClick={logic.openNotesForPlayer}
                                    variant="ghost"
                                    size="icon-sm"
                                    className={cn(
                                        'min-w-0 touch-manipulation',
                                        ACTION_BUTTON_CLASS,
                                    )}
                                >
                                    <CommentIcon className="shrink-0" />
                                </Button>
                            }
                            disabled={
                                !tooltipDeviceInfo.shouldUseHoverInteractions
                            }
                            disableHoverablePopup
                            placement={'top'}
                            offset={4}
                            content={'View Notes'}
                        />
                        <Button
                            aria-label={'Close mini player'}
                            onClick={() => logic.closePlayer()}
                            variant="ghost"
                            size="icon-sm"
                            className={cn(
                                'min-w-0 touch-manipulation',
                                CLOSE_BUTTON_CLASS,
                            )}
                        >
                            <XIcon className="shrink-0" />
                        </Button>
                    </div>
                </div>
                <figure className={'flex-auto relative min-h-0 w-full'}>
                    <div className="size-full">
                        <div ref={playerRef} className="size-full" />
                    </div>
                </figure>
            </Card>
        </Rnd>
    )
}
