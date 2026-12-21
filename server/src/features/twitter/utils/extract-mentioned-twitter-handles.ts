import type { TweetContentEntity } from '@app/common/features/page-interactions/types'
import { normalizeTwitterHandle } from '@app/common/utils/twitter/normalize-twitter-handle'

const TWITTER_MENTION_REGEX = /(^|[^A-Za-z0-9_])@([A-Za-z0-9_]{1,15})/g

export function extractMentionedTwitterHandles(
    metadata: Partial<TweetContentEntity>,
): string[] {
    const text = metadata.text?.trim()
    if (!text) {
        return []
    }

    const handles = new Set<string>()
    for (const match of text.matchAll(TWITTER_MENTION_REGEX)) {
        const handle = normalizeTwitterHandle(match[2])
        if (!handle) {
            continue
        }
        handles.add(handle)
    }

    return [...handles]
}
