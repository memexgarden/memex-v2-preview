import { Logic } from '@app/common/features/core/logic/logic'
import type {
    GetSharedResourceOutput,
    ResolveSharedInviteOutput,
} from '@app/common/features/sharing/types'
import type { NavigateFunction } from 'react-router-dom'
import type { ExtUIContextType } from '@/ui-scripts/types'
import { classifySharedInviteError } from '../utils/shared-invite-error'
import type { ChatThreadEntity } from '@app/common/features/page-interactions/types'
import { getPreservedMobileViewerSearch } from '@/utils/open-in-viewer'
import {
    buildSharedAskPath,
    buildSharedReadPath,
    buildSharedViewPath,
} from '@app/common/features/sharing/shared-link-url'

const SHARED_RESOURCE_INVITE_ID_PATTERN =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function appendParam(
    params: URLSearchParams,
    key: string,
    value?: string,
): void {
    if (value?.trim()) {
        params.set(key, value.trim())
    }
}
function getInviteTokenFromSearch(search: string): string | undefined {
    return new URLSearchParams(search).get('key')?.trim() || undefined
}
function appendQueryString(path: string, queryString: string): string {
    if (!queryString) {
        return path
    }
    return `${path}${path.includes('?') ? '&' : '?'}${queryString}`
}
function buildDashboardSharedResourcePath(params: {
    sharedResourceId: string
    search: string
}): string {
    const preservedParams = new URLSearchParams(
        getPreservedMobileViewerSearch(params.search),
    )
    preservedParams.set('sharedResourceId', params.sharedResourceId)
    return `/dashboard?${preservedParams.toString()}`
}
function buildDashboardChatThreadPath(params: {
    threadId: string
    search: string
}): string {
    const preservedParams = new URLSearchParams(
        getPreservedMobileViewerSearch(params.search),
    )
    preservedParams.set('threadId', params.threadId)
    const queryString = preservedParams.toString()
    return appendQueryString(
        buildSharedAskPath({
            threadContentEntityId: params.threadId,
            inviteToken: getInviteTokenFromSearch(params.search),
        }),
        queryString,
    )
}
function buildDashboardViewPath(params: {
    viewId: string
    search: string
}): string {
    const preservedParams = new URLSearchParams(
        getPreservedMobileViewerSearch(params.search),
    )
    const queryString = preservedParams.toString()
    return appendQueryString(
        buildSharedViewPath({
            viewId: params.viewId,
            inviteToken: getInviteTokenFromSearch(params.search),
        }),
        queryString,
    )
}
function buildViewerSharedPath(params: {
    sharedResourceId: string
    libraryEntryId: string
    search: string
}): string {
    const preservedParams = new URLSearchParams(
        getPreservedMobileViewerSearch(params.search),
    )
    preservedParams.set('sharedResourceId', params.sharedResourceId)
    const queryString = preservedParams.toString()
    return appendQueryString(
        buildSharedReadPath({
            contentId: params.libraryEntryId,
            mode: 'notes',
            inviteToken: getInviteTokenFromSearch(params.search),
        }),
        queryString,
    )
}
function buildSharedResourceInvitePath(params: {
    sharedResourceId: string
    search: string
}): string {
    const preservedParams = new URLSearchParams(
        getPreservedMobileViewerSearch(params.search),
    )
    appendParam(preservedParams, 'sharedResourceId', params.sharedResourceId)
    const queryString = preservedParams.toString()
    return `/dashboard${queryString ? `?${queryString}` : ''}`
}
function getSharedChatThreadEntity(
    resource: GetSharedResourceOutput,
): ChatThreadEntity | null {
    if (
        resource.resourceType !== 'library_entry' ||
        resource.contentType !== 'chatThread'
    ) {
        return null
    }
    return (
        resource.entities.find(
            (entity): entity is ChatThreadEntity =>
                entity.type === 'chatThread',
        ) ?? null
    )
}
function buildSharedResourceOpenPath(params: {
    resource: GetSharedResourceOutput
    search: string
}): string {
    if (
        params.resource.resourceType === 'library_entry' &&
        params.resource.contentType !== 'chatThread'
    ) {
        return buildViewerSharedPath({
            sharedResourceId: params.resource.sharedResourceId,
            libraryEntryId: params.resource.libraryEntryId,
            search: params.search,
        })
    }
    if (
        params.resource.resourceType === 'library_entry' &&
        params.resource.contentType === 'chatThread'
    ) {
        const thread = getSharedChatThreadEntity(params.resource)
        if (thread) {
            return buildDashboardChatThreadPath({
                threadId: thread.id,
                search: params.search,
            })
        }
    }
    return buildDashboardSharedResourcePath({
        sharedResourceId: params.resource.sharedResourceId,
        search: params.search,
    })
}
function buildResolvedSharedInvitePath(params: {
    resolved: ResolveSharedInviteOutput
    search: string
    claimedSharedResourceId?: string
}): string {
    if (params.resolved.kind === 'shared_resource_invite') {
        if (!params.claimedSharedResourceId) {
            throw new Error('Claimed shared resource id is required')
        }
        return buildSharedResourceInvitePath({
            sharedResourceId: params.claimedSharedResourceId,
            search: params.search,
        })
    }
    if (
        params.resolved.resourceType === 'library_entry' &&
        params.resolved.contentType === 'chatThread'
    ) {
        return buildDashboardChatThreadPath({
            threadId: params.resolved.contentId,
            search: params.search,
        })
    }
    if (
        params.resolved.resourceType === 'library_entry' &&
        params.resolved.contentType !== 'chatThread'
    ) {
        return buildViewerSharedPath({
            sharedResourceId: params.resolved.sharedResourceId,
            libraryEntryId: params.resolved.libraryEntryId,
            search: params.search,
        })
    }
    if (params.resolved.resourceType === 'view') {
        return buildDashboardViewPath({
            viewId: params.resolved.viewId,
            search: params.search,
        })
    }
    return buildDashboardSharedResourcePath({
        sharedResourceId: params.resolved.sharedResourceId,
        search: params.search,
    })
}
interface SharedInviteRouteLogicDependencies {
    key: string
    pathname: string
    searchString: string
    auth: ExtUIContextType['bgModules']['auth']
    errorHandling: ExtUIContextType['bgModules']['errorHandling']
    search: ExtUIContextType['bgModules']['search']
    navigate: NavigateFunction
    buildAuthRedirectPath: (params: {
        pathname: string
        search: string
    }) => string
}

interface SharedInviteRouteLogicState {
    errorMessage: string | null
}

export type SharedInviteRouteLogicDeps = Pick<
    SharedInviteRouteLogicDependencies,
    'auth' | 'errorHandling'
>
export type SharedInviteRouteLogicProps = Omit<
    SharedInviteRouteLogicDependencies,
    keyof SharedInviteRouteLogicDeps
>

export class SharedInviteRouteLogic extends Logic<
    SharedInviteRouteLogicDeps & {
        initialInputs: SharedInviteRouteLogicProps
    },
    SharedInviteRouteLogicState
> {
    private ready = false

    private requestId = 0

    constructor(
        deps: SharedInviteRouteLogicDeps & {
            initialInputs: SharedInviteRouteLogicProps
        },
    ) {
        super({
            deps,
            initialState: { errorMessage: null },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.ready = true
        void this.resolveInvite()
    }

    protected onInputsChange(previous: SharedInviteRouteLogicProps): void {
        if (!this.ready) return
        if (
            previous.key !== this.currentInputs.key ||
            previous.pathname !== this.currentInputs.pathname ||
            previous.searchString !== this.currentInputs.searchString ||
            previous.search !== this.currentInputs.search
        ) {
            void this.resolveInvite()
        }
    }

    protected async onCleanup(): Promise<void> {
        this.requestId += 1
    }

    private async resolveInvite(): Promise<void> {
        const signal = this.signal
        const requestId = ++this.requestId
        this.setState({ errorMessage: null })

        if (!this.currentInputs.key) {
            this.setState({ errorMessage: 'Shared invite key is required.' })
            return
        }

        try {
            const authUser = await this.deps.auth.getCurrentAuthUser()
            if (signal.aborted || requestId !== this.requestId) {
                return
            }

            if (authUser) {
                await this.resolveForAuthenticatedUser({ requestId, signal })
                return
            }

            if (
                SHARED_RESOURCE_INVITE_ID_PATTERN.test(this.currentInputs.key)
            ) {
                this.currentInputs.navigate(
                    this.currentInputs.buildAuthRedirectPath({
                        pathname: this.currentInputs.pathname,
                        search: this.currentInputs.searchString,
                    }),
                    { replace: true },
                )
                return
            }

            const claimed =
                await this.deps.auth.ensureAnonymousUserForSharedInvite({
                    key: this.currentInputs.key,
                })
            if (signal.aborted || requestId !== this.requestId) {
                return
            }
            this.currentInputs.navigate(
                buildResolvedSharedInvitePath({
                    resolved: claimed.sharedInvite,
                    search: this.currentInputs.searchString,
                }),
                { replace: true },
            )
        } catch (error) {
            if (signal.aborted || requestId !== this.requestId) {
                return
            }
            const classified = classifySharedInviteError(error)
            if (!classified.isExpectedClientError) {
                this.deps.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'Shared invite resolution failed',
                        errorClass: 'yellow',
                    },
                })
            }
            this.setState({
                errorMessage: classified.message,
            })
        }
    }

    private async resolveForAuthenticatedUser({
        requestId,
        signal,
    }: {
        requestId: number
        signal: AbortSignal
    }): Promise<void> {
        const resolved = await this.currentInputs.search.resolveSharedInvite({
            key: this.currentInputs.key,
        })
        if (signal.aborted || requestId !== this.requestId) {
            return
        }

        if (resolved.kind === 'public_resource') {
            this.currentInputs.navigate(
                buildResolvedSharedInvitePath({
                    resolved,
                    search: this.currentInputs.searchString,
                }),
                { replace: true },
            )
            return
        }

        const claimed =
            await this.currentInputs.search.claimSharedResourceInvite({
                inviteId: resolved.inviteId,
            })
        if (signal.aborted || requestId !== this.requestId) {
            return
        }

        const claimedResource = await this.currentInputs.search
            .getSharedResource({ sharedResourceId: claimed.sharedResourceId })
            .catch(() => null)
        if (signal.aborted || requestId !== this.requestId) {
            return
        }

        const claimedSearchParams = new URLSearchParams(
            this.currentInputs.searchString,
        )
        claimedSearchParams.delete('key')
        const claimedSearch = claimedSearchParams.toString()
            ? `?${claimedSearchParams.toString()}`
            : ''
        this.currentInputs.navigate(
            claimedResource
                ? buildSharedResourceOpenPath({
                      resource: claimedResource,
                      search: claimedSearch,
                  })
                : buildResolvedSharedInvitePath({
                      resolved,
                      claimedSharedResourceId: claimed.sharedResourceId,
                      search: this.currentInputs.searchString,
                  }),
            { replace: true },
        )
    }
}
