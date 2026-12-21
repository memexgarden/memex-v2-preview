import { formatVideoTimestampForDuration } from '../video-range-selector/video-range-selector-logic'

export function formatYoutubeSelectionRange(params: {
    action: string
    videoDuration: number
    selectedStart: number | undefined
    selectedEnd: number | undefined
    includeTimestamp?: boolean
}): string | null {
    const {
        action,
        videoDuration,
        selectedStart,
        selectedEnd,
        includeTimestamp = false,
    } = params
    if (
        !Number.isFinite(videoDuration) ||
        videoDuration <= 0 ||
        selectedStart == null
    )
        return null
    const start = formatVideoTimestampForDuration(
        (selectedStart / 100) * videoDuration,
        videoDuration,
    )
    if (selectedEnd == null)
        return includeTimestamp ? `${action} at ${start}` : null
    const end = formatVideoTimestampForDuration(
        (selectedEnd / 100) * videoDuration,
        videoDuration,
    )
    return `${action} from ${start} to ${end}`
}
