import type { TweetContentEntity } from '@app/common/features/page-interactions/types'
import { mapPublicWebContentIdDeterministicSync } from '@app/common/features/page-interactions/id-policy'
import {
    detectContentType,
    getContentIdForUrl,
} from '@app/common/features/page-interactions/utils'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { isUrlOnDomain } from '@app/common/utils/url-utils/url-host'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { reportAsyncEnrichmentIssue } from '../../../utils/async-enrichment-error-reporting'

function getLinkedArticleUrls(tweet: Partial<TweetContentEntity>): string[] {
    const text = typeof tweet.text === 'string' ? tweet.text : ''
    const candidates =
        Array.isArray(tweet.links) && tweet.links.length > 0
            ? tweet.links.flatMap((link) =>
                  link?.kind === 'media' || link?.kind === 'quote'
                      ? []
                      : [link?.expanded_url],
              )
            : (text.match(/https?:\/\/[^\s<>"'[\]()]+/gi) ?? []).map((url) =>
                  url.replace(/[.,!?;:]+$/, ''),
              )
    const urls = new Map<string, string>()
    for (const candidate of candidates) {
        if (typeof candidate !== 'string' || !URL.canParse(candidate)) continue

        const url = new URL(candidate)
        if (
            !['http:', 'https:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            isUrlOnDomain(url.href, ['t.co']) ||
            !['web', 'substack'].includes(detectContentType(url.href))
        ) {
            continue
        }

        const key = normalizeUrl(url.href)
        if (!urls.has(key)) urls.set(key, url.href)
    }
    return [...urls.values()]
}

export async function saveLinkedTweetArticles(params: {
    deps: FunctionHandlerDeps
    tweetId: string
    tweet: Partial<TweetContentEntity>
    existingTargets?: Set<string>
}): Promise<{ updated: boolean; failed: number }> {
    const { deps, tweetId, tweet } = params
    let updated = false
    let failed = 0
    for (const url of getLinkedArticleUrls(tweet)) {
        try {
            if (
                params.existingTargets?.has(
                    mapPublicWebContentIdDeterministicSync({
                        externalId: getContentIdForUrl(url),
                    }),
                )
            )
                continue
            const type =
                detectContentType(url) === 'substack' ? 'substack' : 'web'
            const { entity } =
                await deps.pageInteractionsRuntimeWorkflow.saveContentEntity(
                    {
                        data: { type, url },
                        requireSharedWebPage: true,
                        skipUserLibrary: !deps.userId,
                        skipBilling: true,
                        waitForIndexing: true,
                    },
                    deps,
                    { source: 'tweet-linked-article' },
                )
            if (
                !('contentEntityId' in entity) ||
                typeof entity.contentEntityId !== 'string'
            ) {
                throw new Error(
                    'Linked article save did not return a content ID',
                )
            }
            await deps.storage.pageInteractions.upsertContentEntityRelationship(
                {
                    sourceContentId: tweetId,
                    targetContentId: entity.contentEntityId,
                    relationshipType: 'reference',
                },
            )
            // The new edge also grants membership to anyone who already
            // saved the post, including saves concurrent with this fetch.
            await deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds(
                {
                    deps,
                    contentId: entity.contentEntityId,
                },
            )
            updated = true
        } catch (error) {
            // The article has its own processing request. An inaccessible
            // article must still leave the saved tweet available to search.
            failed += 1
            reportAsyncEnrichmentIssue({
                backendSentry: deps.services.backendSentry,
                error,
                contentType: 'twitter',
                stage: 'linked-article',
                entityId: tweetId,
                userId: deps.userId,
                extras: { articleOrigin: new URL(url).origin },
            })
        }
    }
    return { updated, failed }
}

// A save by ID or a second reader's save skips post enrichment. The library
// write has already established any known links. Only fetch URLs missing
// from older posts, and refresh membership on the existing search points.
export async function syncSavedSocialPostTargets(params: {
    deps: FunctionHandlerDeps
    postId: string
    libraryId: string
    tweet?: Partial<TweetContentEntity>
}): Promise<void> {
    const { deps, tweet, postId, libraryId } = params
    const ids = await deps.storage.search.getSavedSocialTargetIds(libraryId)
    await Promise.all(
        ids.map((contentId) =>
            deps.pageInteractionsRuntimeWorkflow.syncSearchContentUserIds({
                deps,
                contentId,
            }),
        ),
    )
    if (tweet) {
        await saveLinkedTweetArticles({
            deps,
            tweetId: postId,
            tweet,
            existingTargets: new Set(ids),
        })
    }
}
