export type { ViewsCreateDraft, ViewsRouteOpenRequest } from '../types'
import type { TaskName, TaskState } from '@app/common/features/core/logic/logic'
import { TaskQueue } from '@/utils/tasks'
import { Logic } from '@app/common/features/core/logic/logic'
import { ConfirmationDialogLogic } from '@/features/core/ui/components/confirmation-dialog'
import type { GlobalUIReader } from '@/features/global-ui-state/types'
import type { ViewsReader } from '../types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    ViewEntity,
    ViewAiFilterDefinition,
    ListViewsOutput,
    ViewExpression,
    ViewListItem,
    ViewScopeV1,
    ViewSharingLinkListItem,
} from '@app/common/features/views/types'
import { collectViewExpressionAiFilterIds } from '@app/common/features/views/types'
import type { TagEntity } from '@app/common/features/page-interactions/types'
import type { PersistedContentEntityType } from '@app/common/features/page-interactions/content-entity-types'
import type { PublicUserProfile } from '@app/common/features/users/cloud-functions/types'
import type {
    SharedResourceAccessMode,
    SharedSearchScopeDefinition,
} from '@app/common/features/sharing/types'
import { copyTextToClipboard } from '@/utils/clipboard'
import { buildSharedViewPath } from '@app/common/features/sharing/shared-link-url'
import { getMemexUrl } from '@/utils/memex-url-utils'
import {
    findIncompleteRuleCondition,
    type RuleExpression,
} from '@/features/core/ui/components/rules-designer/expression'
import type { ViewsCreateDraft, ViewsRouteOpenRequest } from '../types'
import {
    rulesFromCreateDraft,
    rulesToViewExpression,
    viewExpressionToRules,
} from './view-rules-draft'

export type { ViewsRouteOperator, ViewsRouteViewActionRequest } from '../types'

export interface ViewsRouteState {
    loadState: TaskState
    loadError: string | null
    deleteViewState: TaskState
    deleteViewError: string | null
    deleteSharedViewLinkState: TaskState
    deleteSharedViewLinkError: string | null
    sharingIdentityState: TaskState
    sharingIdentityError: string | null
    copySharedLinkState: TaskState
    copySharedLinkError: string | null
    views: ViewListItem[]
    isCreateModalOpen: boolean
    createState: TaskState
    createError: string | null
    createInitialSnapshot: string | null
    titleDraft: string
    descriptionDraft: string
    faviconDraft: string
    rulesExpression: RuleExpression | null
    /** The parse error of the rule text field, which blocks saving. */
    rulesTextError: string | null
    editingViewId: string | null
    deletingViewId: string | null
    isShareModalOpen: boolean
    sharingViewId: string | null
    shareAccessMode: Extract<
        SharedResourceAccessMode,
        'public_link' | 'public_link_contribute'
    >
    shareUrl?: string
    shareCreationState: TaskState
    shareCreationError: string | null
    isSharingViewPublic: boolean
    sharePublicAccessState: TaskState
    sharePublicAccessError: string | null
    deletingSharedViewLinkId: string | null
    copiedSharedViewLinkId: string | null
    isShareDisplayNameGateOpen: boolean
    faviconPickerTarget: HTMLElement | null
}

export type ViewsRouteDependencies = Pick<
    ExtUIContextType,
    'services' | 'bgModules' | 'storage'
> & {
    globalReader: Pick<
        GlobalUIReader,
        'state' | 'cachePublicUserProfiles' | 'cachePublicUserProfile'
    > &
        Partial<Pick<GlobalUIReader, 'hydrateCurrentUserPublicProfile'>>
    viewsReader: ViewsReader
    events: Pick<ExtUIContextType['events'], 'emitDetached'>
}

export interface ViewsRouteInputs {
    openRequest?: ViewsRouteOpenRequest | null
    onOpenRequestHandled?: (request: ViewsRouteOpenRequest) => void
}

const DEFAULT_SCOPE: ViewScopeV1 = {
    version: 1,
    expression: {
        type: 'contentType',
        contentType: 'web',
    },
    defaults: {
        sortBy: 'date-desc',
    },
}

function normalizeErrorMessage(error: unknown): string {
    return error instanceof Error ? error.message : 'Something went wrong'
}

function dateTimeLocalToTimestamp(value: string): number | undefined {
    if (!value.trim()) {
        return undefined
    }

    const timestamp = new Date(value).getTime()
    return Number.isFinite(timestamp) ? timestamp : undefined
}

function getListViewPublicProfiles(
    output: ListViewsOutput,
): PublicUserProfile[] {
    const profilesByUserId = new Map<string, PublicUserProfile>()

    for (const view of output.views) {
        if (view.ownerProfile) {
            profilesByUserId.set(view.ownerProfile.userId, view.ownerProfile)
        }
        for (const grant of view.sharing?.grants ?? []) {
            if (grant.profile) {
                profilesByUserId.set(grant.profile.userId, grant.profile)
            }
        }
        for (const link of view.sharing?.links ?? []) {
            for (const grant of link.grants) {
                if (grant.profile) {
                    profilesByUserId.set(grant.profile.userId, grant.profile)
                }
            }
        }
    }

    return [...profilesByUserId.values()]
}

function getAiFilterHydrationError(view: ViewListItem): string | null {
    const referencedIds = collectViewExpressionAiFilterIds(
        view.scope.expression,
    )
    const aiFilters = view.aiFilters ?? []
    const definitionIds = aiFilters.map((definition) => definition.id)
    if (new Set(definitionIds).size !== definitionIds.length) {
        return 'This view has duplicate AI filter definitions. Remove and re-add the affected AI rule before saving.'
    }
    if (referencedIds.some((id) => !id.trim())) {
        return 'This view has an AI rule with a missing reference. Remove and re-add that AI rule before saving.'
    }
    if (new Set(referencedIds).size !== referencedIds.length) {
        return 'This view references the same AI filter more than once. Remove the duplicate AI rule before saving.'
    }

    const definitionById = new Map(
        aiFilters.map((definition) => [definition.id, definition]),
    )
    const missingId = referencedIds.find((id) => !definitionById.has(id))
    if (missingId) {
        return `AI filter "${missingId}" is missing its definition. Remove and re-add that AI rule before saving.`
    }
    const blankPromptId = referencedIds.find(
        (id) => !definitionById.get(id)?.prompt.trim(),
    )
    if (blankPromptId) {
        return `AI filter "${blankPromptId}" has a blank prompt. Enter a prompt or remove the AI rule before saving.`
    }
    return null
}

export function viewScopeToSharedDefinition(
    scope: ViewScopeV1,
): SharedSearchScopeDefinition {
    const definition: SharedSearchScopeDefinition = {
        sortBy: scope.defaults?.sortBy,
    }

    const tagIds = new Set<string>()
    const contentTypes = new Set<PersistedContentEntityType>()

    const visit = (node: ViewExpression) => {
        if (node.type === 'query') {
            definition.query = definition.query
                ? `${definition.query} ${node.text}`
                : node.text
            return
        }
        if (node.type === 'tag') {
            tagIds.add(node.tagId)
            return
        }
        if (node.type === 'contentType') {
            contentTypes.add(node.contentType)
            return
        }
        if (node.type === 'time') {
            definition.timeRange = {
                start: node.start,
                end: node.end,
            }
            return
        }
        if (node.type === 'library' || node.type === 'aiFilter') {
            return
        }
        if (node.type === 'not') {
            return
        }
        node.children.forEach(visit)
    }

    visit(scope.expression)

    if (tagIds.size > 0) {
        definition.tag_ids = [...tagIds]
    }
    if (contentTypes.size > 0) {
        definition.contentTypes = [...contentTypes]
    }

    return definition
}

export class ViewsRouteLogic extends Logic<
    ViewsRouteDependencies & { initialInputs?: ViewsRouteInputs },
    ViewsRouteState,
    never,
    { confirmation: ConfirmationDialogLogic }
> {
    private readonly loadQueue = new TaskQueue()
    private readonly mutationQueue = new TaskQueue()
    private readonly copyQueue = new TaskQueue()
    private shareModalGeneration = 0

    private runQueuedMutation(
        name: TaskName<ViewsRouteState>,
        task: () => Promise<void>,
    ): Promise<void> {
        return this.mutationQueue.run(() =>
            this.signal.aborted
                ? task().catch(() => undefined)
                : this.executeTask(name, task),
        )
    }
    private copiedSharedViewLinkResetTimeout: ReturnType<
        typeof setTimeout
    > | null = null

    constructor(
        deps: ViewsRouteDependencies & { initialInputs?: ViewsRouteInputs },
    ) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                loadError: null,
                deleteViewState: 'pristine',
                deleteViewError: null,
                deleteSharedViewLinkState: 'pristine',
                deleteSharedViewLinkError: null,
                sharingIdentityState: 'pristine',
                sharingIdentityError: null,
                copySharedLinkState: 'pristine',
                copySharedLinkError: null,
                views: [],
                isCreateModalOpen: false,
                createState: 'pristine',
                createError: null,
                createInitialSnapshot: null,
                titleDraft: '',
                descriptionDraft: '',
                faviconDraft: '',
                rulesExpression: null,
                rulesTextError: null,
                editingViewId: null,
                deletingViewId: null,
                isShareModalOpen: false,
                sharingViewId: null,
                shareAccessMode: 'public_link',
                shareUrl: undefined,
                shareCreationState: 'pristine',
                shareCreationError: null,
                isSharingViewPublic: false,
                sharePublicAccessState: 'pristine',
                sharePublicAccessError: null,
                deletingSharedViewLinkId: null,
                copiedSharedViewLinkId: null,
                isShareDisplayNameGateOpen: false,
                faviconPickerTarget: null,
            },
            plugins: {
                confirmation: () => new ConfirmationDialogLogic({}),
            },
        })
    }

    protected async onInitialize(): Promise<void> {
        this.handleOpenRequest()
        await this.loadViews()
    }

    protected onInputsChange(previous: ViewsRouteInputs | undefined): void {
        if (
            previous?.openRequest !== this.currentInputs?.openRequest ||
            previous?.onOpenRequestHandled !==
                this.currentInputs?.onOpenRequestHandled
        ) {
            this.handleOpenRequest()
        }
    }

    /**
     * Runs the parent's open request: a create draft opens the create modal,
     * and a view action opens the share or edit modal once that view is
     * loaded. A handled request goes back to the parent.
     */
    private handleOpenRequest(): void {
        const openRequest = this.currentInputs?.openRequest
        if (openRequest?.createDraft != null) {
            this.openCreateModal(openRequest.createDraft)
            this.currentInputs?.onOpenRequestHandled?.(openRequest)
        }
        this.handleOpenViewActionRequest(openRequest)
    }

    private handleOpenViewActionRequest(
        openRequest = this.currentInputs?.openRequest,
    ): void {
        const viewAction = openRequest?.viewAction
        if (openRequest == null || viewAction == null) {
            return
        }
        const view = this.state.views.find(
            (candidate) => candidate.id === viewAction.viewId,
        )
        if (view == null) {
            return
        }

        if (viewAction.type === 'share') {
            this.openShareModal(view)
        } else {
            this.openEditModal(view)
        }
        this.currentInputs?.onOpenRequestHandled?.(openRequest)
    }

    protected async onCleanup(): Promise<void> {
        this.clearCopiedSharedViewLinkResetTimeout()
    }

    loadViews = (options: { force?: boolean } = {}) => {
        const signal = this.signal
        return this.loadQueue.run(async () => {
            if (signal.aborted) return
            if (!options.force && this.loadViewsFromGlobalCache()) {
                return
            }

            await this.executeTask('load', async () => {
                try {
                    const viewsPromise: Promise<ListViewsOutput> =
                        typeof this.deps.viewsReader?.loadViewsIntoCache ===
                        'function'
                            ? this.deps.viewsReader.loadViewsIntoCache({
                                  force: options.force ?? false,
                              })
                            : this.deps.bgModules.search.listViews({})
                    const output = await viewsPromise
                    if (signal.aborted) return
                    this.deps.globalReader.cachePublicUserProfiles(
                        getListViewPublicProfiles(output),
                    )
                    this.setState({
                        views: output.views,
                    })
                    this.handleOpenViewActionRequest()
                } catch (error) {
                    this.deps.bgModules.errorHandling.events.emitDetached({
                        type: 'captureError',
                        error,
                        options: {
                            context: 'Views load failed',
                            errorClass: 'red',
                        },
                    })
                    if (signal.aborted) return
                    throw new Error(normalizeErrorMessage(error))
                }
            })
        })
    }

    private loadViewsFromGlobalCache(): boolean {
        const cachedViews = this.deps.viewsReader.state
        if (cachedViews?.loadState !== 'success') {
            return false
        }

        this.setState({
            loadState: 'success',
            views: cachedViews.views,
        })
        this.handleOpenViewActionRequest()
        return true
    }

    openCreateModal = (draft?: ViewsCreateDraft) => {
        const rulesExpression = rulesFromCreateDraft(draft)
        const createInitialSnapshot = this.getCreateSnapshot({
            titleDraft: draft?.titleDraft ?? '',
            descriptionDraft: draft?.descriptionDraft ?? '',
            faviconDraft: draft?.faviconDraft ?? '',
            rulesExpression,
        })
        this.setState({
            isCreateModalOpen: true,
            createState: 'pristine',
            createError: null,
            createInitialSnapshot,
            titleDraft: draft?.titleDraft ?? '',
            descriptionDraft: draft?.descriptionDraft ?? '',
            faviconDraft: draft?.faviconDraft ?? '',
            rulesExpression,
            rulesTextError: null,
            editingViewId: null,
        })
    }

    openEditModal = (view: ViewListItem) => {
        const rulesExpression = viewExpressionToRules(
            view.scope.expression,
            view.aiFilters ?? [],
        )
        const createInitialSnapshot = this.getCreateSnapshot({
            titleDraft: view.title,
            descriptionDraft: view.description,
            faviconDraft: view.favicon ?? '',
            rulesExpression,
        })
        this.setState({
            isCreateModalOpen: true,
            createState: 'pristine',
            createError: getAiFilterHydrationError(view),
            createInitialSnapshot,
            editingViewId: view.id,
            titleDraft: view.title,
            descriptionDraft: view.description,
            faviconDraft: view.favicon ?? '',
            rulesExpression,
            rulesTextError: null,
        })
    }

    private getCreateSnapshot(
        state: Pick<
            ViewsRouteState,
            | 'titleDraft'
            | 'descriptionDraft'
            | 'faviconDraft'
            | 'rulesExpression'
        >,
    ): string {
        return JSON.stringify({
            titleDraft: state.titleDraft,
            descriptionDraft: state.descriptionDraft,
            faviconDraft: state.faviconDraft,
            rulesExpression: state.rulesExpression,
        })
    }

    isCreateModalDirty = (state = this.state): boolean => {
        if (!state.isCreateModalOpen || state.createInitialSnapshot == null) {
            return false
        }

        return this.getCreateSnapshot(state) !== state.createInitialSnapshot
    }

    requestCloseCreateModal = (): boolean => {
        if (this.state.createState === 'running') {
            return false
        }
        if (this.isCreateModalDirty()) {
            void this.confirmDiscardCreateModal()
            return false
        }

        return true
    }

    closeCreateModal = () => {
        if (!this.requestCloseCreateModal()) {
            return
        }

        this.discardCreateModal()
    }

    discardCreateModal = () => {
        if (this.state.createState === 'running') {
            return
        }
        this.setState({
            isCreateModalOpen: false,
            createError: null,
            createInitialSnapshot: null,
            editingViewId: null,
            faviconPickerTarget: null,
        })
    }

    /** Asks over the editor whether to drop its unsaved edits. */
    private confirmDiscardCreateModal = async (): Promise<void> => {
        const discard = await this.plugins.confirmation.request({
            title: 'Discard unsaved edits?',
            description: 'Your changes to this view will be lost.',
            confirmLabel: 'Discard',
        })
        if (discard) this.discardCreateModal()
    }

    setTitleDraft = (titleDraft: string) => this.setState({ titleDraft })
    setDescriptionDraft = (descriptionDraft: string) =>
        this.setState({ descriptionDraft })
    setFaviconDraft = (faviconDraft: string) => this.setState({ faviconDraft })
    setRulesExpression = (rulesExpression: RuleExpression | null) =>
        this.setState({ rulesExpression, createError: null })
    setRulesTextError = (rulesTextError: string | null) =>
        this.setState({ rulesTextError })
    openFaviconPicker = (faviconPickerTarget: HTMLElement) => {
        this.setState({ faviconPickerTarget })
    }

    closeFaviconPicker = () => {
        this.setState({ faviconPickerTarget: null })
    }

    selectFavicon = (favicon: string) => {
        this.setState({ faviconDraft: favicon })
        this.closeFaviconPicker()
    }

    private buildSourceExpression(): ViewExpression | null {
        return { type: 'library' }
    }

    private buildScope(rulesExpression: ViewExpression | null): ViewScopeV1 {
        const sourceExpression = this.buildSourceExpression()
        const expression =
            sourceExpression && rulesExpression
                ? {
                      type: 'group' as const,
                      operator: 'AND' as const,
                      children: [sourceExpression, rulesExpression],
                  }
                : (sourceExpression ?? rulesExpression)

        return expression == null
            ? DEFAULT_SCOPE
            : {
                  version: 1,
                  expression,
                  defaults: {
                      sortBy: 'date-desc',
                  },
              }
    }

    private syncSavedViewToLists(
        view: ViewEntity,
        options: { placement: 'top' | 'preserve' },
    ): void {
        const existingIndex = this.state.views.findIndex(
            (candidate) => candidate.id === view.id,
        )
        const existingView =
            existingIndex >= 0 ? this.state.views[existingIndex] : undefined
        const listItem: ViewListItem = {
            ...existingView,
            ...view,
            accessRole: existingView?.accessRole ?? 'owner',
            access: existingView?.access ?? {
                ownerUserId: view.userId,
                writeUserIds: [],
                readUserIds: [],
            },
            sharing: existingView?.sharing,
        }
        const viewsWithoutSavedView = this.state.views.filter(
            (candidate) => candidate.id !== view.id,
        )
        const insertionIndex =
            options.placement === 'preserve' && existingIndex >= 0
                ? existingIndex
                : 0
        const views = [
            ...viewsWithoutSavedView.slice(0, insertionIndex),
            listItem,
            ...viewsWithoutSavedView.slice(insertionIndex),
        ]

        this.setState({
            loadState: 'success',
            views,
        })
        this.deps.viewsReader?.setCachedViews?.(views)
        this.handleOpenViewActionRequest()
    }

    private syncSharedViewLinkToLists({
        viewId,
        link,
        signal,
    }: {
        viewId: string
        link: ViewSharingLinkListItem
        signal: AbortSignal
    }): void {
        const addLink = (view: ViewListItem): ViewListItem => {
            if (view.id !== viewId) {
                return view
            }

            const sharing = view.sharing ?? {
                sharedResourceId: link.sharedResourceId,
                accessMode: link.accessMode,
                publicToken: link.publicToken,
                grants: link.grants,
                links: [],
            }
            const links = [
                link,
                ...(sharing.links ?? []).filter(
                    (candidate) =>
                        candidate.sharedResourceId !== link.sharedResourceId,
                ),
            ]

            return {
                ...view,
                sharing: {
                    ...sharing,
                    links,
                },
            }
        }

        const cache = this.deps.viewsReader
        const cachedViews =
            cache?.state.loadState === 'success' ? cache.state.views : null
        if (cachedViews?.some((view) => view.id === viewId)) {
            cache.setCachedViews(cachedViews.map(addLink))
        }

        if (signal.aborted) return
        const views = this.state.views.map(addLink)
        this.setState({ views })
        if (cachedViews == null) {
            cache?.setCachedViews(views)
        }
    }

    createView = async () => {
        const title = this.state.titleDraft.trim()
        if (!title) {
            this.setState({ createError: 'Title is required' })
            return
        }

        const rulesError =
            (this.state.rulesTextError
                ? 'Fix the rule text before saving.'
                : null) ??
            findIncompleteRuleCondition(this.state.rulesExpression)
        if (rulesError) {
            this.setState({ createState: 'error', createError: rulesError })
            return
        }
        const rules = rulesToViewExpression(this.state.rulesExpression)

        await this.executeTask('create', async () => {
            try {
                if (this.state.editingViewId) {
                    const output = await this.deps.bgModules.search.updateView({
                        viewId: this.state.editingViewId,
                        title,
                        description: this.state.descriptionDraft.trim(),
                        favicon: this.state.faviconDraft,
                        scope: this.buildScope(rules.expression),
                        aiFilters: rules.aiFilters,
                    })
                    this.syncSavedViewToLists(output.view, {
                        placement: 'preserve',
                    })
                } else {
                    const output = await this.deps.bgModules.search.createView({
                        title,
                        description: this.state.descriptionDraft.trim(),
                        favicon: this.state.faviconDraft,
                        scope: this.buildScope(rules.expression),
                        aiFilters: rules.aiFilters,
                    })
                    this.syncSavedViewToLists(output.view, { placement: 'top' })
                }
                this.setState({
                    isCreateModalOpen: false,
                    createError: null,
                    createInitialSnapshot: null,
                    editingViewId: null,
                    titleDraft: '',
                    descriptionDraft: '',
                    faviconDraft: '',
                    rulesExpression: null,
                    rulesTextError: null,
                    faviconPickerTarget: null,
                })
            } catch (error) {
                throw new Error(normalizeErrorMessage(error))
            }
        })
    }

    deleteView = async (view: ViewListItem) => {
        if (
            !(await this.plugins.confirmation.request(
                `Delete view "${view.title}"?`,
            ))
        ) {
            return
        }

        this.setState({ deletingViewId: view.id, createError: null })
        await this.runQueuedMutation('deleteView', async () => {
            try {
                await this.deps.bgModules.search.deleteView({
                    viewId: view.id,
                })
                if (this.signal.aborted) return
                this.discardCreateModal()
                await this.loadViews({ force: true })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'View deletion failed',
                        errorClass: 'red',
                    },
                })
                this.setState({ createError: normalizeErrorMessage(error) })
                throw new Error(normalizeErrorMessage(error))
            } finally {
                this.setState({ deletingViewId: null })
            }
        })
    }

    deleteEditingView = async () => {
        const view = this.state.views.find(
            (candidate) => candidate.id === this.state.editingViewId,
        )
        if (view != null) {
            await this.deleteView(view)
        }
    }

    openShareModal = (view: ViewListItem) => {
        this.shareModalGeneration++
        this.clearCopiedSharedViewLinkResetTimeout()
        this.setState({
            isShareModalOpen: true,
            sharingViewId: view.id,
            shareAccessMode: 'public_link',
            shareUrl: undefined,
            shareCreationState:
                this.state.shareCreationState === 'running'
                    ? 'running'
                    : 'pristine',
            shareCreationError: null,
            isSharingViewPublic: view.sharing?.accessMode === 'public',
            sharePublicAccessState: 'pristine',
            sharePublicAccessError: null,
            sharingIdentityError: null,
            deleteSharedViewLinkError: null,
            deletingSharedViewLinkId: null,
            copiedSharedViewLinkId: null,
        })
    }

    closeShareModal = () => {
        this.shareModalGeneration++
        this.clearCopiedSharedViewLinkResetTimeout()
        this.setState({
            isShareModalOpen: false,
            sharingViewId: null,
            shareUrl: undefined,
            shareCreationState:
                this.state.shareCreationState === 'running'
                    ? 'running'
                    : 'pristine',
            shareCreationError: null,
            isSharingViewPublic: false,
            sharePublicAccessState: 'pristine',
            sharePublicAccessError: null,
            sharingIdentityError: null,
            deleteSharedViewLinkError: null,
            deletingSharedViewLinkId: null,
            copiedSharedViewLinkId: null,
            isShareDisplayNameGateOpen: false,
        })
    }

    setShareAccessMode = (
        shareAccessMode: ViewsRouteState['shareAccessMode'],
    ) => this.setState({ shareAccessMode })

    private getCurrentUserCachedPublicProfile =
        (): PublicUserProfile | null => {
            const userId = this.deps.globalReader.state.user?.id?.trim()
            if (!userId) {
                return null
            }

            return (
                this.deps.globalReader.state.publicUserProfilesById?.[userId] ??
                null
            )
        }

    private getCurrentUserSharingDisplayName = (): string | null => {
        const userDisplayName = this.deps.globalReader.state.user?.name?.trim()
        if (userDisplayName) {
            return userDisplayName
        }

        return this.getCurrentUserCachedPublicProfile()?.name?.trim() || null
    }

    private loadCurrentUserSharingDisplayName = async (
        signal: AbortSignal,
    ): Promise<string | null> => {
        const existingDisplayName = this.getCurrentUserSharingDisplayName()
        if (existingDisplayName) {
            return existingDisplayName
        }

        const userId = this.deps.globalReader.state.user?.id?.trim()
        if (!userId) {
            return null
        }

        const hydrate = this.deps.globalReader.hydrateCurrentUserPublicProfile
        const publicProfile =
            typeof hydrate === 'function'
                ? await hydrate()
                : await this.deps.bgModules.userProfile?.fetchCurrentPublicProfile?.()
        if (signal.aborted) return null
        if (publicProfile) {
            this.deps.globalReader.cachePublicUserProfile?.(publicProfile)
        }

        return (
            this.getCurrentUserSharingDisplayName() ||
            publicProfile?.name?.trim() ||
            null
        )
    }

    private currentUserHasSharingDisplayName = (): boolean =>
        this.deps.globalReader.state.user == null ||
        this.getCurrentUserSharingDisplayName() != null

    closeShareDisplayNameGate = () => {
        this.setState({ isShareDisplayNameGateOpen: false })
    }

    getSharingView = (state = this.state): ViewListItem | null =>
        state.views.find((view) => view.id === state.sharingViewId) ?? null

    getSharingDefinition = (): SharedSearchScopeDefinition => {
        const view = this.getSharingView()
        return view
            ? viewScopeToSharedDefinition(view.scope)
            : { sortBy: 'date-desc' }
    }

    buildPublicViewUrl = (token: string, view: ViewListItem | null): string => {
        const viewId = view?.id
        return getMemexUrl(
            viewId
                ? buildSharedViewPath({ viewId, inviteToken: token })
                : `/invite?key=${encodeURIComponent(token)}`,
        )
    }

    /** The link that opens the View without a key once keyless access is on. */
    getSharingViewKeylessUrl = (state = this.state): string | null =>
        state.sharingViewId
            ? getMemexUrl(buildSharedViewPath({ viewId: state.sharingViewId }))
            : null

    /** Turns access without a key on or off; the switch moves at once. */
    setSharingViewPublic = async (isPublic: boolean) => {
        const view = this.getSharingView()
        if (!view || view.accessRole !== 'owner') {
            return
        }

        const wasPublic = this.state.isSharingViewPublic
        this.setState({
            isSharingViewPublic: isPublic,
            sharePublicAccessError: null,
        })
        await this.runQueuedMutation('sharePublicAccess', async () => {
            try {
                await this.deps.bgModules.libraryResources.setViewPublic({
                    viewId: view.id,
                    isPublic,
                })
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'View access without a key update failed',
                        errorClass: 'red',
                    },
                })
                if (!this.signal.aborted) {
                    this.setState({ isSharingViewPublic: wasPublic })
                }
                throw new Error(normalizeErrorMessage(error))
            }
            if (this.signal.aborted) return
            await this.loadViews({ force: true })
        })
    }

    getSharingLinks = (
        view = this.getSharingView(),
    ): ViewSharingLinkListItem[] =>
        view?.sharing?.links?.filter((link) => link.publicToken?.trim()) ?? []

    private clearCopiedSharedViewLinkResetTimeout = () => {
        if (this.copiedSharedViewLinkResetTimeout == null) {
            return
        }
        clearTimeout(this.copiedSharedViewLinkResetTimeout)
        this.copiedSharedViewLinkResetTimeout = null
    }

    private markSharedViewLinkCopied = (copiedSharedViewLinkId: string) => {
        this.clearCopiedSharedViewLinkResetTimeout()
        this.setState({ copiedSharedViewLinkId })
        this.copiedSharedViewLinkResetTimeout = setTimeout(() => {
            this.setState({ copiedSharedViewLinkId: null })
            this.copiedSharedViewLinkResetTimeout = null
        }, 3000)
    }

    createSharedViewLink = async () => {
        const userId = this.deps.globalReader.state.user?.id
        const view = this.getSharingView()
        if (!view) {
            return
        }

        const signal = this.signal
        const generation = this.shareModalGeneration
        const isCurrentModal = () =>
            !signal.aborted && generation === this.shareModalGeneration
        this.setState({
            sharingIdentityError: null,
            deleteSharedViewLinkError: null,
        })
        await this.executeTask('shareCreation', async () => {
            try {
                const result = await this.deps.bgModules.search.shareView({
                    viewId: view.id,
                    accessMode: this.state.shareAccessMode,
                    title: view.title,
                    description: view.description,
                })
                if (!result.publicToken) {
                    throw new Error('Shared view did not return a public token')
                }
                const link: ViewSharingLinkListItem = {
                    sharedResourceId: result.sharedResourceId,
                    accessMode: result.accessMode,
                    publicToken: result.publicToken,
                    createdAt: new Date().toISOString(),
                    grants: [],
                }
                const shareUrl = this.buildPublicViewUrl(
                    result.publicToken,
                    view,
                )
                if (this.deps.globalReader.state.user?.id === userId) {
                    this.syncSharedViewLinkToLists({
                        viewId: view.id,
                        link,
                        signal,
                    })
                }
                const didCopy = await copyTextToClipboard(
                    this.deps.services.clipboard,
                    shareUrl,
                )
                    .then(() => true)
                    .catch(() => false)
                if (!isCurrentModal()) return

                this.setState({ shareUrl })
                if (didCopy) {
                    this.markSharedViewLinkCopied('created-link')
                }
            } catch (error) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'views:create-share-link',
                        errorClass: 'red',
                    },
                })
                if (isCurrentModal()) {
                    throw new Error(normalizeErrorMessage(error))
                }
                this.deps.events.emitDetached({
                    type: 'showError',
                    errorCategory: 'red',
                    message: `Could not create the View link: ${normalizeErrorMessage(error)}`,
                })
            }
        })
    }

    createSharedViewLinkWithDisplayNameGate = async () => {
        if (!this.currentUserHasSharingDisplayName()) {
            this.setState({
                shareCreationError: null,
                deleteSharedViewLinkError: null,
            })
            const signal = this.signal
            await this.executeTask('sharingIdentity', async () => {
                const displayName =
                    await this.loadCurrentUserSharingDisplayName(signal)
                if (signal.aborted) return
                if (displayName) {
                    await this.createSharedViewLink()
                    return
                }

                this.setState({
                    isShareDisplayNameGateOpen: true,
                    shareCreationState: 'pristine',
                    shareCreationError: null,
                })
            })
            return
        }

        await this.createSharedViewLink()
    }

    createSharedViewLinkAfterDisplayNameGate = async () => {
        this.setState({ isShareDisplayNameGateOpen: false })
        await this.createSharedViewLink()
    }

    copySharedViewLink = () => {
        if (!this.state.shareUrl) {
            return
        }
        void this.copySharedLink(this.state.shareUrl, 'created-link')
    }

    copyExistingSharedViewLink = (link: ViewSharingLinkListItem) => {
        if (!link.publicToken) {
            return
        }
        void this.copySharedLink(
            this.buildPublicViewUrl(link.publicToken, this.getSharingView()),
            link.sharedResourceId,
        )
    }

    private copySharedLink = (url: string, linkId: string) => {
        const signal = this.signal
        return this.copyQueue.run(async () => {
            const copy = async () => {
                await copyTextToClipboard(this.deps.services.clipboard, url)
                if (signal.aborted) return
                this.markSharedViewLinkCopied(linkId)
            }
            if (signal.aborted) {
                await copy().catch(() => undefined)
                return
            }
            await this.executeTask('copySharedLink', copy)
        })
    }

    deleteSharedViewLink = async (link: ViewSharingLinkListItem) => {
        if (
            !(await this.plugins.confirmation.request(
                'Remove this sharing link? Everyone using it will lose access to this View, but their contributions will stay.',
            ))
        ) {
            return
        }

        this.setState({
            deletingSharedViewLinkId: link.sharedResourceId,
            shareCreationError: null,
            sharingIdentityError: null,
            deleteSharedViewLinkError: null,
        })
        await this.runQueuedMutation('deleteSharedViewLink', async () => {
            try {
                await this.deps.bgModules.search.deleteSharedViewLink({
                    sharedResourceId: link.sharedResourceId,
                })
                if (this.signal.aborted) return
                await this.loadViews({ force: true })
            } catch (error) {
                this.setState({
                    shareCreationError: normalizeErrorMessage(error),
                })
                throw new Error(normalizeErrorMessage(error))
            } finally {
                this.setState({ deletingSharedViewLinkId: null })
            }
        })
    }
}
