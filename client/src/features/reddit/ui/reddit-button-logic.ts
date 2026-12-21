import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { Logic } from '@app/common/features/core/logic/logic'
import { generateUUID } from '@app/common/utils/generate-uuid'
import { isOnboardingRedditUrl } from '@app/common/features/onboarding/constants'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { isMemexTutorialPage } from '@/utils/memex-url-utils'
import { getContentIdForUrl } from '@/utils/page-interactions'
import { hasSiteContentScriptServices } from '@/services/content-script/site-services'

const REDDIT_ORIGIN = 'https://www.reddit.com'

function ensureAbsoluteRedditPermalink(permalink: string): string {
    try {
        return new URL(permalink, REDDIT_ORIGIN).toString()
    } catch {
        return permalink
    }
}

export interface RedditButtonLogicState {
    loadState: TaskState
    loadError: string | null
}

export interface RedditButtonLogicDependencies extends ExtUIContextType {
    permalink: string
}

export type RedditButtonLogicDeps = Pick<
    RedditButtonLogicDependencies,
    'services' | 'globalLogic' | 'bgModules' | 'storage'
>
export type RedditButtonLogicProps = Omit<
    RedditButtonLogicDependencies,
    keyof RedditButtonLogicDeps | 'globalState'
>

export class RedditButtonLogic extends Logic<
    RedditButtonLogicDeps & { initialInputs: RedditButtonLogicProps },
    RedditButtonLogicState
> {
    constructor(
        deps: RedditButtonLogicDeps & { initialInputs: RedditButtonLogicProps },
    ) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                loadError: null,
            },
        })
    }

    savePostViaInteraction = async () => {
        const permalink = ensureAbsoluteRedditPermalink(
            this.currentInputs.permalink,
        )
        const saveRequest = { id: generateUUID(), url: permalink }
        await this.executeTask('load', async () => {
            try {
                this.currentInputs.events.emitDetached({
                    type: 'showSaveNotification',
                    notificationType: 'reddit',
                    status: 'saving',
                    saveRequest,
                })
                let entity: ContentEntity
                const externalId = getContentIdForUrl(permalink)
                const result =
                    await this.deps.bgModules.pageInteractions.getContentInfoByExternalId(
                        { externalId },
                    )

                entity = result.page as ContentEntity

                if (
                    typeof window !== 'undefined' &&
                    window.location.hostname.includes('reddit.com') &&
                    !result.page
                ) {
                    const { services } = this.deps
                    if (!hasSiteContentScriptServices(services)) {
                        throw new Error(
                            'The Reddit button needs the extension content script',
                        )
                    }
                    entity =
                        await services.reddit.getPostDataByPermalink(permalink)
                    entity =
                        await this.deps.bgModules.pageInteractions.createPageFromData(
                            {
                                data: {
                                    ...entity,
                                    url: permalink,
                                },
                            },
                        )
                } else if (result.page) {
                    const externalId = getContentIdForUrl(permalink)
                    const result =
                        await this.deps.bgModules.pageInteractions.getContentInfoByExternalId(
                            { externalId },
                        )
                    if (!result.page) {
                        throw new Error('Reddit post not found')
                    }
                    entity = result.page
                } else {
                    entity =
                        await this.deps.bgModules.pageInteractions.createPageFromData(
                            {
                                data: {
                                    ...entity,
                                    url: permalink,
                                },
                            },
                        )
                }

                this.deps.globalLogic.addContentEntitiesToCache([entity])
                this.currentInputs.events.emitDetached({
                    type: 'showSaveNotification',
                    notificationType: 'reddit',
                    status: 'success',
                    saveRequest: { ...saveRequest, entity },
                })

                if (isOnboardingRedditUrl(permalink)) {
                    this.currentInputs.events.emitDetached({
                        type: 'onboarding_completeSubsteps',
                        substepIds: ['save-reddit-feed-post'],
                    })
                }

                if (
                    typeof window !== 'undefined' &&
                    (window.location.hostname.includes('memex.garden') ||
                        window.location.pathname.includes('/dashboard') ||
                        isMemexTutorialPage(window.location.href))
                ) {
                    this.currentInputs.events.emitDetached({
                        type: 'sidebarOpen',
                        tab: 'search',
                        forceOpen: true,
                    })
                }
            } catch (err) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: err,
                    options: {
                        context: 'reddit:save-post',
                        errorClass: 'yellow',
                    },
                })
                this.currentInputs.events.emitDetached({
                    type: 'showSaveNotification',
                    notificationType: 'reddit',
                    status: 'error',
                    saveRequest,
                })
                throw err
            }
        })
    }
}
