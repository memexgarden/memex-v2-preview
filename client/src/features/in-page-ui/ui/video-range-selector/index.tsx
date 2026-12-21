import { useLogic } from '@/features/core/logic/use-logic'
import { Button } from '@/features/core/ui/coss/button'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { Popover, PopoverPopup } from '@/features/core/ui/coss/popover'
import { Slider } from '@/features/core/ui/coss/slider'
import {
    canResetSelection,
    formatVideoTimestampForDuration,
    getPlaybackPosition,
    getPlaybackTimeParts,
    VideoRangeSelectorLogic,
    type VideoRangeSelectorInputs,
} from './video-range-selector-logic'
import { PlaybackTimeField } from './playback-time-field'
import { XIcon } from '@/features/icons'

const HIDE_TRACK_INDICATOR = '*:*:*:first:hidden'

export const VideoRangeSelector = ({
    portalContainer,
    ...inputs
}: VideoRangeSelectorInputs & {
    portalContainer?: ShadowRoot
}) => {
    const { logic, state } = useLogic({
        LogicClass: VideoRangeSelectorLogic,
        deps: {},
        inputs,
    })
    const { resetButtonRef } = logic
    const { compactReader, selection, videoDuration, videoTime } = inputs
    const ready = Number.isFinite(videoDuration) && videoDuration > 0
    const { editorTarget, editorDraft, editorInvalid } = state
    const playbackPosition = getPlaybackPosition(videoTime, videoDuration)
    const maxTime = getPlaybackTimeParts(videoDuration)

    return (
        <div className="flex w-full items-center gap-2 px-2 py-1">
            {compactReader && (
                <span className="shrink-0 text-xs tabular-nums">
                    {formatVideoTimestampForDuration(videoTime, videoDuration)}
                </span>
            )}
            <div
                role="presentation"
                className="flex min-w-0 grow touch-none items-center py-3"
                onPointerDownCapture={ready ? logic.startSelection : undefined}
                onTouchStartCapture={
                    ready ? logic.preventTrackTouchStart : undefined
                }
                onPointerMove={logic.moveSelection}
                onPointerUp={logic.finishSelection}
                onLostPointerCapture={logic.cancelSelection}
                onPointerCancel={logic.cancelSelection}
                onPointerOver={(event) => {
                    if (
                        ready &&
                        event.pointerType === 'mouse' &&
                        !event.buttons
                    ) {
                        logic.showEditor(event.target)
                    }
                }}
                onPointerOut={logic.hideEditorLater}
                onFocus={logic.focusThumb}
                onBlur={logic.hideEditorLater}
                onKeyDown={logic.editThumb}
            >
                <Slider
                    aria-label="Video timeline"
                    className={cn(
                        'min-w-0',
                        selection.length < 2 && HIDE_TRACK_INDICATOR,
                    )}
                    getAriaLabel={(index) =>
                        selection.length < 2
                            ? 'Timestamp'
                            : index === 0
                              ? 'Range start'
                              : 'Range end'
                    }
                    disabled={!ready}
                    step={0.01}
                    minStepsBetweenValues={1}
                    thumbCollisionBehavior="none"
                    value={
                        selection.length > 1
                            ? selection
                            : (selection[0] ?? playbackPosition)
                    }
                    onValueChange={logic.moveThumb}
                />
            </div>
            {editorTarget && (
                <Popover
                    open
                    modal={false}
                    onOpenChange={(open, details) =>
                        !open && logic.dismissEditor(details.reason)
                    }
                >
                    <PopoverPopup
                        anchor={editorTarget.thumb}
                        portalProps={{ container: portalContainer }}
                        side="top"
                        tooltipStyle
                        initialFocus={false}
                        finalFocus={false}
                        aria-label="Edit timestamp"
                        onPointerEnter={logic.keepEditorOpen}
                        onPointerLeave={logic.hideEditorLater}
                    >
                        <div className="flex flex-col items-center gap-1">
                            <div className="flex items-center gap-1">
                                <PlaybackTimeField
                                    value={
                                        editorDraft ??
                                        getPlaybackTimeParts(
                                            editorTarget.initialTime,
                                        )
                                    }
                                    maxHoursDigits={maxTime.hours.length}
                                    invalid={editorInvalid}
                                    groupRef={logic.setEditorField}
                                    onChange={logic.changeTimeSegment}
                                    onBlur={logic.finishEditing}
                                    onKeyDown={logic.handleEditorKey}
                                    onPaste={logic.pasteTimestamp}
                                    onSelectSegment={logic.selectTimeSegment}
                                />
                                {canResetSelection(inputs) && (
                                    <Button
                                        ref={resetButtonRef}
                                        variant="ghost"
                                        size="sm"
                                        onFocus={logic.keepEditorOpen}
                                        onBlur={logic.hideEditorLater}
                                        onClick={logic.clearSelection}
                                    >
                                        <XIcon />
                                        Reset
                                    </Button>
                                )}
                            </div>
                            {editorInvalid && (
                                <span role="alert" className="text-destructive">
                                    Enter a time up to {maxTime.hours}:
                                    {maxTime.minutes}:{maxTime.seconds}.
                                </span>
                            )}
                        </div>
                    </PopoverPopup>
                </Popover>
            )}
        </div>
    )
}
