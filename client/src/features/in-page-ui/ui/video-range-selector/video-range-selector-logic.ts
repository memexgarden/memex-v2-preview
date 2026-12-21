import { Logic } from '@app/common/features/core/logic/logic'

export interface VideoRangeSelectorInputs {
    compactReader?: boolean
    selection: number[]
    onChange: (values: number[]) => void
    onSeek: (seconds: number) => void
    videoDuration: number
    videoTime: number
}

interface TimestampEditorTarget {
    thumb: HTMLElement
    index: number
    initialTime: number
}

export const PLAYBACK_TIME_SEGMENTS = ['hours', 'minutes', 'seconds'] as const
type PlaybackTimeSegment = (typeof PLAYBACK_TIME_SEGMENTS)[number]
export type PlaybackTimeParts = Record<PlaybackTimeSegment, string>

type TimelinePointer = Pick<
    PointerEvent,
    | 'button'
    | 'isPrimary'
    | 'pointerId'
    | 'clientX'
    | 'target'
    | 'stopPropagation'
> & {
    currentTarget: HTMLDivElement
}

const padTimeSegment = (value: number) => String(value).padStart(2, '0')

export function getPlaybackPosition(time: number, duration: number): number {
    if (!Number.isFinite(time) || !Number.isFinite(duration) || duration <= 0) {
        return 0
    }
    return Math.max(0, Math.min(100, (time / duration) * 100))
}

export function getPlaybackTimeParts(seconds: number): PlaybackTimeParts {
    const total = Number.isFinite(seconds) ? Math.floor(seconds + 0.000001) : 0
    return {
        hours: padTimeSegment(Math.floor(total / 3600)),
        minutes: padTimeSegment(Math.floor((total % 3600) / 60)),
        seconds: padTimeSegment(total % 60),
    }
}

export function formatVideoTimestampForDuration(
    seconds: number,
    duration: number,
): string {
    const parts = getPlaybackTimeParts(seconds)
    return duration >= 3600
        ? `${parts.hours}:${parts.minutes}:${parts.seconds}`
        : `${parts.minutes}:${parts.seconds}`
}

export function canResetSelection({
    selection,
    videoDuration,
    videoTime,
}: VideoRangeSelectorInputs): boolean {
    const [start, end] = selection
    if (end != null) return true
    if (start == null) return false
    return (
        formatVideoTimestampForDuration(
            (start / 100) * videoDuration,
            videoDuration,
        ) !== formatVideoTimestampForDuration(videoTime, videoDuration)
    )
}

const THUMB = '[data-slot="slider-thumb"]'

export class VideoRangeSelectorLogic extends Logic<
    { initialInputs: VideoRangeSelectorInputs },
    {
        editorTarget: TimestampEditorTarget | null
        editorDraft: PlaybackTimeParts | null
        editorInvalid: boolean
    }
> {
    readonly resetButtonRef = { current: null as HTMLButtonElement | null }
    private editorField: HTMLDivElement | null = null
    private hideTimer?: ReturnType<typeof setTimeout>
    private returningFocus = false
    private focusEditorOnMount = false
    private previewedDraft?: PlaybackTimeParts
    private gesture?: {
        pointerId: number
        clientX: number
        start: number
        previous: number[]
        moved: boolean
    }

    constructor(deps: { initialInputs: VideoRangeSelectorInputs }) {
        super({
            deps,
            initialState: {
                editorTarget: null,
                editorDraft: null,
                editorInvalid: false,
            },
        })
    }

    private findThumb(target: EventTarget | null): HTMLElement | null {
        return target && 'closest' in target
            ? (target as Element).closest(THUMB)
            : null
    }

    private positionAt(element: HTMLElement, clientX: number): number | null {
        const track = element.querySelector('[data-slot="slider-track"]')
        if (!track) return null
        const { left, width } = track.getBoundingClientRect()
        const inset =
            (track.querySelector(THUMB)?.getBoundingClientRect().width ?? 0) / 2
        if (width <= inset * 2) return null
        const value = ((clientX - left - inset) / (width - inset * 2)) * 100
        return Math.round(Math.max(0, Math.min(100, value)) * 100) / 100
    }

    private updateSelection(selection: number[]) {
        // A single mobile timestamp seeks without pinning the playback thumb.
        this.currentInputs.onChange(
            this.currentInputs.compactReader && selection.length === 1
                ? []
                : selection,
        )
    }

    startSelection = (event: TimelinePointer) => {
        if (
            event.button !== 0 ||
            !event.isPrimary ||
            this.findThumb(event.target)
        )
            return
        const start = this.positionAt(event.currentTarget, event.clientX)
        if (start == null) return
        event.stopPropagation()
        event.currentTarget.setPointerCapture(event.pointerId)
        this.closeEditor()
        this.gesture = {
            pointerId: event.pointerId,
            clientX: event.clientX,
            start,
            previous: this.currentInputs.selection,
            moved: false,
        }
        this.updateSelection([start])
        if (this.currentInputs.compactReader) {
            this.currentInputs.onSeek(
                (start / 100) * this.currentInputs.videoDuration,
            )
        }
    }

    preventTrackTouchStart = (
        event: Pick<TouchEvent, 'target' | 'stopPropagation'>,
    ) => {
        if (!this.findThumb(event.target)) event.stopPropagation()
    }

    moveSelection = (event: TimelinePointer) => {
        const gesture = this.gesture
        if (gesture?.pointerId !== event.pointerId) return
        if (Math.abs(event.clientX - gesture.clientX) >= 3) gesture.moved = true
        if (!gesture.moved) return
        const end = this.positionAt(event.currentTarget, event.clientX)
        if (end == null) return
        if (this.currentInputs.compactReader) {
            this.currentInputs.onSeek(
                (end / 100) * this.currentInputs.videoDuration,
            )
        }
        this.updateSelection(
            gesture.start === end
                ? [end]
                : [Math.min(gesture.start, end), Math.max(gesture.start, end)],
        )
    }

    finishSelection = (event: TimelinePointer) => {
        this.moveSelection(event)
        if (this.gesture?.pointerId === event.pointerId)
            this.gesture = undefined
    }

    cancelSelection = (event: TimelinePointer) => {
        if (this.gesture?.pointerId !== event.pointerId) return
        const { previous } = this.gesture
        this.gesture = undefined
        this.updateSelection(previous)
    }

    moveThumb = (
        value: number | readonly number[],
        { activeThumbIndex }: { activeThumbIndex: number },
    ) => {
        const next = typeof value === 'number' ? [value] : [...value]
        this.updateSelection(next)
        const position = next[activeThumbIndex]
        if (position != null) {
            this.currentInputs.onSeek(
                (position / 100) * this.currentInputs.videoDuration,
            )
        }
    }

    showEditor = (target: EventTarget | null, refresh = false) => {
        const thumb = this.findThumb(target)
        if (!thumb || this.editorField?.querySelector(':focus')) return
        this.keepEditorOpen()
        if (!refresh && this.state.editorTarget?.thumb === thumb) return
        const thumbs = thumb.parentElement?.querySelectorAll(THUMB)
        if (!thumbs) return
        const index = Array.from(thumbs).indexOf(thumb)
        if (index < 0) return
        const { selection, videoTime, videoDuration } = this.currentInputs
        const position =
            selection[index] ?? getPlaybackPosition(videoTime, videoDuration)
        this.setState({
            editorTarget: {
                thumb,
                index,
                initialTime: (position / 100) * videoDuration,
            },
            editorDraft: null,
            editorInvalid: false,
        })
    }

    focusThumb = (event: { target: HTMLElement }) => {
        if (!this.returningFocus && event.target.matches(':focus-visible'))
            this.showEditor(event.target)
    }

    editThumb = (
        event: Pick<
            KeyboardEvent,
            'key' | 'target' | 'preventDefault' | 'stopPropagation'
        >,
    ) => {
        if (event.key !== 'Enter' || !this.findThumb(event.target)) return
        event.preventDefault()
        event.stopPropagation()
        this.focusEditorOnMount = !this.editorField
        this.showEditor(event.target, true)
        if (this.editorField) this.focusTimeSegment(0)
    }

    setEditorField = (element: HTMLDivElement | null) => {
        this.editorField = element
        if (element && this.focusEditorOnMount) {
            this.focusEditorOnMount = false
            this.focusTimeSegment(0)
        }
    }

    private focusTimeSegment(index: number) {
        const input = this.editorField?.querySelectorAll('input')[index]
        input?.focus({ preventScroll: true })
        input?.select()
    }

    selectTimeSegment = ({
        currentTarget,
    }: {
        currentTarget: HTMLInputElement
    }) => {
        currentTarget.select()
    }

    keepEditorOpen = () => clearTimeout(this.hideTimer)

    hideEditorLater = () => {
        this.keepEditorOpen()
        this.hideTimer = setTimeout(() => {
            if (
                !this.editorField?.querySelector(':focus') &&
                !this.resetButtonRef.current?.matches(':focus') &&
                !this.state.editorTarget?.thumb.querySelector(':focus-visible')
            ) {
                this.closeEditor()
            }
        }, 300)
    }

    closeEditor = () => {
        this.previewedDraft = undefined
        this.focusEditorOnMount = false
        this.keepEditorOpen()
        this.setState({
            editorTarget: null,
            editorDraft: null,
            editorInvalid: false,
        })
    }

    private updateTimeDraft(draft: PlaybackTimeParts) {
        if (this.state.editorTarget)
            this.setState({ editorDraft: draft, editorInvalid: false })
    }

    changeTimeSegment = ({
        currentTarget,
    }: {
        currentTarget: HTMLInputElement
    }) => {
        const { editorTarget, editorDraft } = this.state
        const segment = PLAYBACK_TIME_SEGMENTS.find(
            (name) => name === currentTarget.name,
        )
        if (!editorTarget || segment == null) return
        const current =
            editorDraft ?? getPlaybackTimeParts(editorTarget.initialTime)
        const digits = currentTarget.value.replace(/\D/g, '')
        this.updateTimeDraft({ ...current, [segment]: digits })
        if (digits.length === currentTarget.maxLength) {
            this.focusTimeSegment(PLAYBACK_TIME_SEGMENTS.indexOf(segment) + 1)
        }
    }

    pasteTimestamp = (
        event: Pick<ClipboardEvent, 'clipboardData' | 'preventDefault'>,
    ) => {
        const text = event.clipboardData?.getData('text').trim()
        if (!text?.includes(':')) return
        event.preventDefault()
        const match = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})$/.exec(text)
        if (!match) {
            if (this.state.editorTarget) this.setState({ editorInvalid: true })
            return
        }
        const [, hours = '0', minutes, seconds] = match
        this.updateTimeDraft({
            hours: hours.padStart(2, '0'),
            minutes: minutes.padStart(2, '0'),
            seconds: seconds.padStart(2, '0'),
        })
    }

    saveTimestamp = (confirmDefault = false) => {
        const { editorTarget, editorDraft, editorInvalid } = this.state
        const { selection, videoDuration } = this.currentInputs
        if (editorTarget && editorInvalid) return false
        if (!editorTarget || editorDraft == null) {
            if (editorTarget && confirmDefault && !selection.length) {
                this.updateSelection([
                    getPlaybackPosition(
                        editorTarget.initialTime,
                        videoDuration,
                    ),
                ])
            }
            return true
        }
        const hours = Number(editorDraft.hours)
        const minutes = Number(editorDraft.minutes)
        const seconds = Number(editorDraft.seconds)
        const totalSeconds = hours * 3600 + minutes * 60 + seconds
        if (minutes > 59 || seconds > 59 || totalSeconds > videoDuration) {
            this.setState({ editorInvalid: true })
            return false
        }

        if (editorDraft !== this.previewedDraft) {
            this.currentInputs.onSeek(totalSeconds)
        }
        const percent = (totalSeconds / videoDuration) * 100
        const [start, end] = selection
        this.updateSelection(
            end == null
                ? [percent]
                : editorTarget.index === 0
                  ? percent < end
                      ? [percent, end]
                      : [end]
                  : percent > start
                    ? [start, percent]
                    : [start],
        )
        this.closeEditor()
        return true
    }

    finishEditing = (event: { relatedTarget: Node | null }) => {
        if (
            this.editorField?.contains(event.relatedTarget) ||
            (event.relatedTarget &&
                event.relatedTarget === this.resetButtonRef.current)
        )
            return
        this.saveTimestamp()
        this.hideEditorLater()
    }

    dismissEditor = (reason: string) => {
        if (reason === 'escape-key') {
            this.returnToThumb()
            return
        }
        this.saveTimestamp()
        this.closeEditor()
    }

    clearSelection = () => {
        this.closeEditor()
        this.updateSelection([])
    }

    handleEditorKey = (
        event: Pick<
            KeyboardEvent,
            'key' | 'target' | 'preventDefault' | 'stopPropagation'
        >,
    ) => {
        event.stopPropagation()
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
            event.preventDefault()
            const { editorTarget, editorDraft } = this.state
            const input =
                this.editorField?.querySelector<HTMLInputElement>('input:focus')
            if (!editorTarget || !input || input !== event.target) return
            const { hours, minutes, seconds } =
                editorDraft ?? getPlaybackTimeParts(editorTarget.initialTime)
            const total =
                Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds)
            const unit =
                input.name === 'hours'
                    ? 3600
                    : input.name === 'minutes'
                      ? 60
                      : 1
            const next = total + (event.key === 'ArrowUp' ? unit : -unit)
            const bounded = Math.max(
                0,
                Math.min(next, this.currentInputs.videoDuration),
            )
            this.previewedDraft = getPlaybackTimeParts(bounded)
            this.updateTimeDraft(this.previewedDraft)
            this.currentInputs.onSeek(Math.floor(bounded))
            return
        }
        if (
            event.key === ':' ||
            event.key === 'ArrowLeft' ||
            event.key === 'ArrowRight'
        ) {
            const inputs = Array.from(
                this.editorField?.querySelectorAll('input') ?? [],
            )
            const current = inputs.findIndex((input) => input === event.target)
            const next = current + (event.key === 'ArrowLeft' ? -1 : 1)
            if (current >= 0 && (event.key === ':' || inputs[next])) {
                event.preventDefault()
                this.focusTimeSegment(next)
            }
            return
        }
        if (event.key !== 'Enter' && event.key !== 'Escape') return
        event.preventDefault()
        if (event.key === 'Enter') {
            const thumb = this.state.editorTarget?.thumb
            if (this.saveTimestamp(true)) this.returnToThumb(thumb)
        } else {
            this.returnToThumb()
        }
    }

    private returnToThumb(thumb = this.state.editorTarget?.thumb) {
        this.closeEditor()
        this.returningFocus = true
        thumb?.querySelector('input')?.focus({ preventScroll: true })
        this.returningFocus = false
    }

    protected async onCleanup(): Promise<void> {
        this.keepEditorOpen()
    }
}
