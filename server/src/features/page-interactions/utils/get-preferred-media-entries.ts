import { type YoutubeContentEntity } from './save-content-entity-shared'

export function getPreferredMediaEntries(
    ...values: Array<YoutubeContentEntity['media'] | undefined>
): YoutubeContentEntity['media'] | undefined {
    for (const value of values) {
        if (Array.isArray(value) && value.length > 0) {
            return value
        }
    }

    return undefined
}
