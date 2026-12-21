import type { TwitterBotMentionRow } from '../types'

export function isStaleProcessingMention(
    mentionRow: TwitterBotMentionRow,
    thresholdMs: number,
    now: number = Date.now(),
): mentionRow is TwitterBotMentionRow & { updated_at: string } {
    if (mentionRow.status !== 'processing') {
        return false
    }

    const updatedAtValue = mentionRow.updated_at?.trim()
    if (!updatedAtValue?.length) {
        return false
    }

    const updatedAtMs = Date.parse(updatedAtValue)
    if (!Number.isFinite(updatedAtMs)) {
        return false
    }

    const elapsedMs = now - updatedAtMs
    return elapsedMs >= thresholdMs
}
