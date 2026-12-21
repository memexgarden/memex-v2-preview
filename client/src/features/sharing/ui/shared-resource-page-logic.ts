import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ChatThreadEntity } from '@app/common/features/page-interactions/types'
import type {
    GetSharedResourceOutput,
    VisitedSharedLinkListItem,
} from '@app/common/features/sharing/types'
import type { OptionsContextType } from '@/options-script/types'
import { dispatchOptimisticSharedNavigation } from './optimistic-shared-navigation'
import { buildInvitePath } from '../utils/invite-url'

const SHARED_SEARCH_TAG_ROOT_ID = 'shared-search-root'

export interface SharedResourcePageLogicDependencies {
    search: OptionsContextType['bgModules']['search']
    globalLogic: OptionsContextType['globalLogic']
    hasAuthSession: OptionsContextType['globalState']['hasAuthSession']
    currentUserId?: string
    visitedSharedLinks: OptionsContextType['globalState']['visitedSharedLinks']
    sharedResourceId?: string
    token?: string
    initialOptimisticLink?: VisitedSharedLinkListItem | null
}

export interface SharedResourcePageLogicState {
    visitedSharedLinks: VisitedSharedLinkListItem[]
    visitedSharedLinksLoadState: 'running' | 'success' | 'error'
    visitedSharedLinksError: string | null
    pendingVisitedSharedResourceId: string | null
    deletingVisitedSharedResourceId: string | null
    editingVisitedSharedResourceId: string | null
    savingVisitedSharedResourceId: string | null
    visitedLinkAliasDraft: string
    resource: GetSharedResourceOutput | null
    loadedToken?: string
    loadState: 'running' | 'success' | 'error'
    errorMessage: string | null
    optimisticVisitedLink: VisitedSharedLinkListItem | null
    sharedViewTokenRejected: boolean
}

export const getSharedResourceErrorMessage = (
    errorMessage?: string | null,
): string => {
    const normalized = errorMessage?.toLowerCase() ?? ''

    if (
        normalized.includes('invalid shared resource token') ||
        normalized.includes('invalid shared search token') ||
        normalized.includes('shared resource not found') ||
        normalized.includes('shared search not found') ||
        normalized.includes('500 internal server error')
    ) {
        return 'This shared link is invalid, expired, or has been revoked.'
    }

    return errorMessage ?? 'This shared content could not be opened.'
}

export type SharedResourcePageLogicDeps = Pick<
    SharedResourcePageLogicDependencies,
    'globalLogic'
>
export type SharedResourcePageLogicProps = Omit<
    SharedResourcePageLogicDependencies,
    keyof SharedResourcePageLogicDeps
>

export class SharedResourcePageLogic extends Logic<
    SharedResourcePageLogicDeps & {
        initialInputs: SharedResourcePageLogicProps
    },
    SharedResourcePageLogicState,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private ready = false
    private visitedLinksLoadVersion = 0
    private resourceLoadVersion = 0

    constructor(
        deps: SharedResourcePageLogicDeps & {
            initialInputs: SharedResourcePageLogicProps
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                visitedSharedLinks: props.visitedSharedLinks,
                visitedSharedLinksLoadState: 'success',
                visitedSharedLinksError: null,
                pendingVisitedSharedResourceId: null,
                deletingVisitedSharedResourceId: null,
                editingVisitedSharedResourceId: null,
                savingVisitedSharedResourceId: null,
                visitedLinkAliasDraft: '',
                resource: null,
                loadedToken: undefined,
                loadState: 'running',
                errorMessage: null,
                optimisticVisitedLink:
                    props.initialOptimisticLink ??
                    getOptimisticVisitedLinkFromHistory(),
                sharedViewTokenRejected: false,
            },
            plugins: { confirmation: () => new ConfirmationDialogLogic({}) },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.ready = true
        this.applyPageInputs()
    }

    private applyPageInputs(
        previousDependencies?: Readonly<SharedResourcePageLogicProps>,
    ): void {
        if (previousDependencies == null) {
            this.loadVisitedSharedLinks()
            this.loadSharedResource()
            return
        }

        const tokenChanged =
            previousDependencies.token !== this.currentInputs.token
        const sharedResourceChanged =
            previousDependencies.sharedResourceId !==
            this.currentInputs.sharedResourceId
        const optimisticLinkChanged =
            previousDependencies.initialOptimisticLink !==
            this.currentInputs.initialOptimisticLink
        const searchChanged =
            previousDependencies.search !== this.currentInputs.search
        const authSessionChanged =
            previousDependencies.hasAuthSession !==
            this.currentInputs.hasAuthSession
        const visitedLinksLengthChanged =
            previousDependencies.visitedSharedLinks.length !==
            this.currentInputs.visitedSharedLinks.length

        if (tokenChanged) {
            this.setState({ sharedViewTokenRejected: false })
        }

        if (tokenChanged || sharedResourceChanged || optimisticLinkChanged) {
            this.setState({
                optimisticVisitedLink:
                    this.currentInputs.initialOptimisticLink ??
                    getOptimisticVisitedLinkFromHistory(),
            })
        }

        if (searchChanged || authSessionChanged || visitedLinksLengthChanged) {
            this.loadVisitedSharedLinks()
        }

        if (
            searchChanged ||
            authSessionChanged ||
            sharedResourceChanged ||
            (tokenChanged && !this.currentInputs.token)
        ) {
            this.loadSharedResource()
        }
    }

    protected onInputsChange(previous: SharedResourcePageLogicProps): void {
        if (this.ready) this.applyPageInputs(previous)
    }

    protected async onCleanup(): Promise<void> {
        this.visitedLinksLoadVersion += 1
        this.resourceLoadVersion += 1
    }

    getSharedChatThreadEntity(
        state: Readonly<SharedResourcePageLogicState>,
    ): ChatThreadEntity | undefined {
        const resource = state.resource
        if (
            resource?.resourceType !== 'library_entry' ||
            resource.contentType !== 'chatThread'
        ) {
            return undefined
        }

        return resource.entities.find(
            (entity): entity is ChatThreadEntity =>
                entity.type === 'chatThread',
        )
    }

    canEditSharedChatThread(
        state: Readonly<SharedResourcePageLogicState>,
        currentUserId: string | undefined,
    ): boolean {
        const resource = state.resource
        return (
            resource?.resourceType === 'library_entry' &&
            resource.contentType === 'chatThread' &&
            currentUserId === resource.ownerUserId
        )
    }

    rejectSharedViewToken = (): void => {
        this.setState({ sharedViewTokenRejected: true })
        this.loadSharedResource()
    }

    setVisitedLinkAliasDraft = (visitedLinkAliasDraft: string): void => {
        this.setState({ visitedLinkAliasDraft })
    }

    openVisitedSharedLink = (link: VisitedSharedLinkListItem): void => {
        if (typeof window === 'undefined') {
            return
        }

        const isActiveSharedLink =
            link.sharedResourceId === this.state.resource?.sharedResourceId
        const nextUrl = isActiveSharedLink
            ? '/dashboard'
            : buildInvitePath(link.publicToken)

        dispatchOptimisticSharedNavigation({
            token: isActiveSharedLink ? undefined : link.publicToken,
            optimisticVisitedLink: isActiveSharedLink ? null : link,
        })

        window.history.pushState(
            {
                optimisticVisitedLink: isActiveSharedLink ? null : link,
            },
            '',
            nextUrl,
        )
        window.dispatchEvent(new PopStateEvent('popstate'))
    }

    deleteVisitedSharedLink = async (
        link: VisitedSharedLinkListItem,
    ): Promise<void> => {
        if (
            !(await this.plugins.confirmation.request(
                'Do you want to remove this shared link from your visited list?',
            ))
        ) {
            return
        }

        this.setState({
            deletingVisitedSharedResourceId: link.sharedResourceId,
            visitedSharedLinksError: null,
        })

        try {
            await this.currentInputs.search.deleteVisitedSharedSearchLink({
                sharedResourceId: link.sharedResourceId,
            })
            // A list read started before the write can return the old row.
            this.visitedLinksLoadVersion += 1
            const visitedSharedLinks = this.state.visitedSharedLinks.filter(
                (currentLink) =>
                    currentLink.sharedResourceId !== link.sharedResourceId,
            )
            this.deps.globalLogic.setVisitedSharedLinks(visitedSharedLinks)
            if (this.signal.aborted) return
            this.setState({
                visitedSharedLinks,
                visitedSharedLinksLoadState:
                    this.state.visitedSharedLinksLoadState === 'running'
                        ? 'success'
                        : this.state.visitedSharedLinksLoadState,
                pendingVisitedSharedResourceId:
                    this.state.pendingVisitedSharedResourceId ===
                    link.sharedResourceId
                        ? null
                        : this.state.pendingVisitedSharedResourceId,
            })
        } catch (error) {
            this.setState({
                visitedSharedLinksError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to remove visited shared link',
            })
        } finally {
            this.setState({ deletingVisitedSharedResourceId: null })
        }
    }

    startEditingVisitedSharedLinkAlias = (
        link: VisitedSharedLinkListItem,
    ): void => {
        this.setState({
            editingVisitedSharedResourceId: link.sharedResourceId,
            visitedLinkAliasDraft: link.alias ?? link.title ?? '',
        })
    }

    cancelEditingVisitedSharedLinkAlias = (): void => {
        this.setState({
            editingVisitedSharedResourceId: null,
            visitedLinkAliasDraft: '',
        })
    }

    handleVisitedLinkAliasKeyDown = (
        event: { key: string; stopPropagation(): void; preventDefault(): void },
        link: VisitedSharedLinkListItem,
    ): void => {
        event.stopPropagation()
        if (event.key === 'Enter') {
            event.preventDefault()
            void this.saveVisitedSharedLinkAlias(link)
        } else if (event.key === 'Escape') {
            event.preventDefault()
            this.cancelEditingVisitedSharedLinkAlias()
        }
    }

    saveVisitedSharedLinkAlias = async (
        link: VisitedSharedLinkListItem,
    ): Promise<void> => {
        const alias = this.state.visitedLinkAliasDraft
        this.setState({
            savingVisitedSharedResourceId: link.sharedResourceId,
            visitedSharedLinksError: null,
        })

        try {
            await this.currentInputs.search.updateVisitedSharedSearchLinkAlias({
                sharedResourceId: link.sharedResourceId,
                alias,
            })
            // A list read started before the write can return the old row.
            this.visitedLinksLoadVersion += 1
            const normalizedAlias = alias.trim() || undefined
            const visitedSharedLinks = this.state.visitedSharedLinks.map(
                (currentLink) =>
                    currentLink.sharedResourceId === link.sharedResourceId
                        ? { ...currentLink, alias: normalizedAlias }
                        : currentLink,
            )
            this.deps.globalLogic.setVisitedSharedLinks(visitedSharedLinks)
            if (this.signal.aborted) return
            this.setState({
                visitedSharedLinks,
                visitedSharedLinksLoadState:
                    this.state.visitedSharedLinksLoadState === 'running'
                        ? 'success'
                        : this.state.visitedSharedLinksLoadState,
                editingVisitedSharedResourceId: null,
                visitedLinkAliasDraft: '',
            })
        } catch (error) {
            this.setState({
                visitedSharedLinksError:
                    error instanceof Error
                        ? error.message
                        : 'Failed to save visited shared link alias',
            })
        } finally {
            this.setState({ savingVisitedSharedResourceId: null })
        }
    }

    private loadVisitedSharedLinks(): void {
        const loadVersion = ++this.visitedLinksLoadVersion

        if (this.currentInputs.hasAuthSession !== true) {
            this.deps.globalLogic.setVisitedSharedLinks([])
            this.setState({
                visitedSharedLinks: [],
                visitedSharedLinksLoadState: 'success',
                visitedSharedLinksError: null,
            })
            return
        }

        this.setState({
            visitedSharedLinksLoadState:
                this.currentInputs.visitedSharedLinks.length === 0
                    ? 'running'
                    : this.state.visitedSharedLinksLoadState,
            visitedSharedLinksError: null,
        })

        void this.currentInputs.search
            .listVisitedSharedSearchLinks({})
            .then((result) => {
                if (
                    this.signal.aborted ||
                    loadVersion !== this.visitedLinksLoadVersion
                ) {
                    return
                }

                this.deps.globalLogic.setVisitedSharedLinks(result.links)
                this.setState({
                    visitedSharedLinks: result.links,
                    visitedSharedLinksLoadState: 'success',
                })
            })
            .catch((error: unknown) => {
                if (
                    this.signal.aborted ||
                    loadVersion !== this.visitedLinksLoadVersion
                ) {
                    return
                }

                this.setState({
                    visitedSharedLinksLoadState: 'error',
                    visitedSharedLinksError:
                        error instanceof Error
                            ? error.message
                            : 'Failed to load shared links',
                })
            })
    }

    private loadSharedResource(): void {
        const loadVersion = ++this.resourceLoadVersion

        if (this.currentInputs.token && !this.state.sharedViewTokenRejected) {
            return
        }

        this.setState({ loadState: 'running', errorMessage: null })

        void this.currentInputs.search
            .getSharedResource({
                sharedResourceId: this.currentInputs.sharedResourceId,
                token: this.currentInputs.token,
            })
            .then((resource) => {
                if (
                    this.signal.aborted ||
                    loadVersion !== this.resourceLoadVersion
                ) {
                    return
                }

                if (resource.resourceType === 'search_scope') {
                    this.deps.globalLogic.plugins.tags.setSharedResourceTags(
                        resource.tagEntities,
                        SHARED_SEARCH_TAG_ROOT_ID,
                    )
                }

                this.setState({
                    resource,
                    loadedToken: this.currentInputs.token,
                    optimisticVisitedLink: null,
                    loadState: 'success',
                })
            })
            .catch((error: unknown) => {
                if (
                    this.signal.aborted ||
                    loadVersion !== this.resourceLoadVersion
                ) {
                    return
                }

                this.setState({
                    loadState: 'error',
                    errorMessage:
                        error instanceof Error
                            ? error.message
                            : 'Failed to load shared content',
                })
            })
    }
}

function getOptimisticVisitedLinkFromHistory(): VisitedSharedLinkListItem | null {
    if (typeof window === 'undefined') {
        return null
    }

    const candidate = (
        window.history.state as { optimisticVisitedLink?: unknown }
    )?.optimisticVisitedLink

    if (!candidate || typeof candidate !== 'object') {
        return null
    }

    const maybeLink = candidate as Partial<VisitedSharedLinkListItem>
    if (
        typeof maybeLink.sharedResourceId !== 'string' ||
        typeof maybeLink.publicToken !== 'string' ||
        (maybeLink.resourceType !== 'search_scope' &&
            maybeLink.resourceType !== 'library_entry')
    ) {
        return null
    }

    return maybeLink as VisitedSharedLinkListItem
}
