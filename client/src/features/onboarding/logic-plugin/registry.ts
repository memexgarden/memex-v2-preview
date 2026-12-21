import type {
    OnboardingActionEvent,
    OnboardingSubstepId,
} from '@app/common/features/onboarding/types'
import {
    isOnboardingMemexWikipediaUrl,
    isOnboardingRedditUrl,
    isOnboardingTikTokUrl,
    isOnboardingTutorialUrl as isKnownOnboardingTutorialUrl,
    isOnboardingTwitterUrl,
    isOnboardingYoutubeUrl,
} from '@app/common/features/onboarding/constants'

type PendingSelector = {
    metadata: Record<string, unknown>
    targetContentId: string
}

export function isOnboardingTutorialUrl(url: string): boolean {
    return isKnownOnboardingTutorialUrl(url)
}

export function resolveOnboardingSubstepIdForAction(params: {
    action: OnboardingActionEvent['kind']
    url: string
}): OnboardingSubstepId | null {
    if (params.action === 'open-search') {
        return isKnownOnboardingTutorialUrl(params.url) ? 'open-search' : null
    }

    if (isOnboardingMemexWikipediaUrl(params.url)) {
        if (params.action === 'save-page') {
            return 'save-page-web'
        }
        if (params.action === 'tag-page') {
            return 'tag-page-web'
        }
        if (params.action === 'save-image') {
            return 'annotation-web-save-image'
        }
    }

    if (isOnboardingYoutubeUrl(params.url)) {
        if (params.action === 'save-page') {
            return 'save-page-youtube'
        }
    }

    if (isOnboardingTwitterUrl(params.url)) {
        return params.action === 'save-page' ? 'save-tweet' : null
    }

    if (isOnboardingRedditUrl(params.url)) {
        if (params.action === 'save-page') {
            return 'save-reddit-feed-post'
        }
    }

    if (isOnboardingTikTokUrl(params.url)) {
        if (params.action === 'save-page') {
            return 'save-page-tiktok'
        }
    }

    return null
}

export function resolveOnboardingSubstepIdsForAction(params: {
    action: OnboardingActionEvent['kind']
    url: string
}): OnboardingSubstepId[] {
    const substepId = resolveOnboardingSubstepIdForAction(params)
    return substepId ? [substepId] : []
}

export function resolveOnboardingSummarizeSubstepId(
    url: string,
): OnboardingSubstepId | null {
    if (isOnboardingYoutubeUrl(url)) {
        return 'summarize-youtube'
    }

    if (isOnboardingMemexWikipediaUrl(url)) {
        return 'summarize-web'
    }

    if (isOnboardingTwitterUrl(url)) {
        return 'summarize-twitter-video'
    }

    return null
}

export function resolveOnboardingTwitterInteractionSubstepId(params: {
    url: string
    interaction: 'save' | 'like' | 'bookmark' | 'retweet'
}): OnboardingSubstepId | null {
    if (!isOnboardingTwitterUrl(params.url)) {
        return null
    }

    type OnboardingTwitterInteraction = (typeof params)['interaction']
    const substepIdsByInteraction: Record<
        OnboardingTwitterInteraction,
        OnboardingSubstepId
    > = {
        save: 'save-tweet',
        bookmark: 'bookmark-tweet',
        like: 'like-tweet',
        retweet: 'retweet-tweet',
    }

    return substepIdsByInteraction[params.interaction]
}

export function resolveOnboardingSubstepIdsForPendingSelectors(params: {
    newSelectors: PendingSelector[]
    getTargetUrl: (targetContentId: string) => string | null | undefined
}): OnboardingSubstepId[] {
    const substepIds = new Set<OnboardingSubstepId>()

    for (const selector of params.newSelectors) {
        const selectorType =
            typeof selector.metadata.selector_type === 'string'
                ? selector.metadata.selector_type
                : null

        if (selectorType === 'text_selector') {
            const targetUrl = params.getTargetUrl(selector.targetContentId)
            if (!targetUrl) {
                continue
            }

            let substepId: OnboardingSubstepId | null = null
            if (isOnboardingMemexWikipediaUrl(targetUrl)) {
                substepId = 'annotation-web-highlight'
            }

            if (substepId) {
                substepIds.add(substepId)
            }
            continue
        }

        if (selectorType === 'media_range') {
            const startTime =
                typeof selector.metadata.start_time === 'number'
                    ? selector.metadata.start_time
                    : null
            const endTime =
                typeof selector.metadata.end_time === 'number'
                    ? selector.metadata.end_time
                    : null

            if (startTime != null && endTime == null) {
                substepIds.add('timestamp-note')
                continue
            }

            if (startTime != null && endTime != null && endTime > startTime) {
                substepIds.add('range-note')
            }
            continue
        }

        if (selectorType === 'video_screenshot') {
            substepIds.add('snapshot-note')
        }
    }

    return [...substepIds]
}
