import { CardPanel } from '@/features/core/ui/coss/card'
import { Card } from '@/features/core/ui/coss/card'
import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ConfirmationDialog } from '@/features/core/ui/components/confirmation-dialog'
import type { ComponentType, FC, ReactNode } from 'react'
import type {
    GetSharedSearchScopeOutput,
    VisitedSharedLinkListItem,
} from '@app/common/features/sharing/types'
import type { Props as DashboardProps } from '@/features/dashboard/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { useLogic } from '@/features/core/logic/use-logic'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { useUIContext } from '@/ui-scripts/context-provider'
import type { OptionsContextType } from '@/options-script/types'
import { AnimatedLandingHeroIconMarqueeBackground } from '@/features/sharing/ui/hero-icon-marquee-background'
import { VisitedSharedLinksSection } from './visited-shared-links-section'
import { OptimisticLibraryEntrySkeleton } from './optimistic-library-entry-skeleton'
import { OptimisticSearchScopeSkeleton } from './optimistic-search-scope-skeleton'
import {
    getSharedResourceErrorMessage,
    SharedResourcePageLogic,
} from './shared-resource-page-logic'
export { getSharedResourceErrorMessage } from './shared-resource-page-logic'
export interface SharedResourcePageProps {
    Dashboard: ComponentType<DashboardProps>
    SharedViewWelcome: ComponentType<{
        Dashboard: ComponentType<DashboardProps>
        token: string
        onNotViewToken(): void
    }>
    SharedResultSurface: ComponentType<{ children: ReactNode }>
    SearchComponent: ComponentType<{
        displayContext: 'dashboard'
        isUnifiedSurface: boolean
        sharedSearchScope: GetSharedSearchScopeOutput
        sharedSearchToken?: string
        filterPosition: 'right'
    }>
    AgentChatView: ComponentType<{
        displayContext: 'dashboard'
        isUnifiedSurface: boolean
        readOnly: boolean
        agentSessionId: string
        sharedThreadEntities: ContentEntity[]
    }>
    ContentViewerPage: ComponentType<{
        context: OptionsContextType
        sharedContentId?: string
        sharedPublicToken?: string
        sharedResourceId: string
        sharedToolMode: 'notes'
    }>
    sharedResourceId?: string
    token?: string
    optimisticVisitedLink?: VisitedSharedLinkListItem | null
}

export const SharedResourcePage: FC<SharedResourcePageProps> = ({
    Dashboard,
    SharedViewWelcome,
    SharedResultSurface,
    SearchComponent,
    AgentChatView,
    ContentViewerPage,
    sharedResourceId,
    token,
    optimisticVisitedLink: initialOptimisticLink,
}) => {
    const context = useUIContext<OptionsContextType['globalLogic']>()
    const globalState = useLogicState(context.globalLogic)
    const hasAuthSession = globalState.hasAuthSession
    const currentUserId = globalState.user?.id
    const globalVisitedSharedLinks = globalState.visitedSharedLinks
    const { logic, state } = useLogic({
        LogicClass: SharedResourcePageLogic,
        deps: { globalLogic: context.globalLogic },
        inputs: {
            search: context.bgModules.search,
            hasAuthSession,
            currentUserId,
            visitedSharedLinks: globalVisitedSharedLinks,
            sharedResourceId,
            token,
            initialOptimisticLink,
        },
    })
    const {
        deletingVisitedSharedResourceId,
        editingVisitedSharedResourceId,
        errorMessage,
        loadState,
        loadedToken,
        optimisticVisitedLink,
        pendingVisitedSharedResourceId,
        resource,
        savingVisitedSharedResourceId,
        sharedViewTokenRejected,
        visitedLinkAliasDraft,
        visitedSharedLinks,
        visitedSharedLinksError,
        visitedSharedLinksLoadState,
    } = state
    if (token && !sharedViewTokenRejected) {
        return (
            <>
                {
                    <SharedViewWelcome
                        Dashboard={Dashboard}
                        token={token}
                        onNotViewToken={logic.rejectSharedViewToken}
                    />
                }
                <ConfirmationDialog logic={logic.plugins.confirmation} />
            </>
        )
    }
    if (loadState === 'running' && !resource) {
        if (optimisticVisitedLink) {
            return (
                <>
                    {
                        <div
                            className={cn(
                                'min-h-screen bg-background relative isolate',
                            )}
                        >
                            <SharedPageHeroBackground />
                            {optimisticVisitedLink.title ||
                            optimisticVisitedLink.description ? (
                                <div
                                    className={cn(
                                        'w-full max-w-270 mx-auto pt-8 px-6 pb-2 flex flex-col gap-3 relative z-1',
                                    )}
                                >
                                    {optimisticVisitedLink.title ? (
                                        <span>
                                            {optimisticVisitedLink.title}
                                        </span>
                                    ) : null}
                                    {optimisticVisitedLink.description ? (
                                        <span
                                            className={cn(
                                                undefined,
                                                'text-muted-foreground',
                                            )}
                                        >
                                            {optimisticVisitedLink.description}
                                        </span>
                                    ) : null}
                                </div>
                            ) : null}
                            {optimisticVisitedLink.resourceType ===
                            'library_entry' ? (
                                <>
                                    {hasAuthSession ? (
                                        <div
                                            className={cn(
                                                'fixed top-2.5 bottom-2.5 left-0 w-70 mb-2 ml-2 z-121 pt-0 max-lg:hidden',
                                            )}
                                        >
                                            <Card
                                                className={cn(
                                                    'max-h-full overflow-hidden',
                                                )}
                                            >
                                                <CardPanel>
                                                    <VisitedSharedLinksSection
                                                        title="Visited Shared Links"
                                                        links={
                                                            visitedSharedLinks
                                                        }
                                                        loadState={
                                                            visitedSharedLinksLoadState
                                                        }
                                                        errorMessage={
                                                            visitedSharedLinksError
                                                        }
                                                        activeSharedResourceId={
                                                            optimisticVisitedLink.sharedResourceId
                                                        }
                                                        pendingSharedResourceId={
                                                            pendingVisitedSharedResourceId
                                                        }
                                                        deletingSharedResourceId={
                                                            deletingVisitedSharedResourceId
                                                        }
                                                        editingSharedResourceId={
                                                            editingVisitedSharedResourceId
                                                        }
                                                        savingSharedResourceId={
                                                            savingVisitedSharedResourceId
                                                        }
                                                        aliasDraft={
                                                            visitedLinkAliasDraft
                                                        }
                                                        onAliasDraftChange={
                                                            logic.setVisitedLinkAliasDraft
                                                        }
                                                        onOpenLink={
                                                            logic.openVisitedSharedLink
                                                        }
                                                        onStartEditingAlias={
                                                            logic.startEditingVisitedSharedLinkAlias
                                                        }
                                                        onCancelEditingAlias={
                                                            logic.cancelEditingVisitedSharedLinkAlias
                                                        }
                                                        onSaveAlias={
                                                            logic.saveVisitedSharedLinkAlias
                                                        }
                                                        onAliasKeyDown={
                                                            logic.handleVisitedLinkAliasKeyDown
                                                        }
                                                        onDeleteLink={
                                                            logic.deleteVisitedSharedLink
                                                        }
                                                    />
                                                </CardPanel>
                                            </Card>
                                        </div>
                                    ) : null}
                                    <OptimisticLibraryEntrySkeleton />
                                </>
                            ) : (
                                <OptimisticSearchScopeSkeleton />
                            )}
                        </div>
                    }
                    <ConfirmationDialog logic={logic.plugins.confirmation} />
                </>
            )
        }
        return (
            <>
                {
                    <div
                        className={cn(
                            'min-h-screen bg-background relative isolate',
                        )}
                    >
                        <SharedPageHeroBackground />
                        <div
                            className={cn(
                                'relative z-1 min-h-screen flex items-center justify-center p-6',
                            )}
                        >
                            <Spinner />
                        </div>
                    </div>
                }
                <ConfirmationDialog logic={logic.plugins.confirmation} />
            </>
        )
    }
    if (loadState === 'error' || !resource) {
        return (
            <>
                {
                    <div
                        className={cn(
                            'min-h-screen bg-background relative isolate',
                        )}
                    >
                        <SharedPageHeroBackground />
                        <div
                            className={cn(
                                'relative z-1 min-h-screen flex items-center justify-center p-6',
                            )}
                        >
                            <Card
                                className={cn('relative z-1 w-full max-w-120')}
                            >
                                <CardPanel>
                                    <span>Shared content unavailable</span>
                                    <span
                                        className={cn(
                                            undefined,
                                            'text-muted-foreground',
                                        )}
                                    >
                                        {getSharedResourceErrorMessage(
                                            errorMessage,
                                        )}
                                    </span>
                                </CardPanel>
                            </Card>
                        </div>
                    </div>
                }
                <ConfirmationDialog logic={logic.plugins.confirmation} />
            </>
        )
    }
    return (
        <SharedResultSurface>
            {
                <div
                    className={cn(
                        'min-h-screen bg-background relative isolate',
                    )}
                >
                    <SharedPageHeroBackground />
                    {resource.title || resource.description ? (
                        <div
                            className={cn(
                                'w-full max-w-270 mx-auto pt-8 px-6 pb-2 flex flex-col gap-3 relative z-1',
                            )}
                        >
                            {resource.title ? (
                                <span>{resource.title}</span>
                            ) : null}
                            {resource.description ? (
                                <span
                                    className={cn(
                                        undefined,
                                        'text-muted-foreground',
                                    )}
                                >
                                    {resource.description}
                                </span>
                            ) : null}
                        </div>
                    ) : null}
                    {resource.resourceType === 'search_scope' ? (
                        <SearchComponent
                            displayContext="dashboard"
                            isUnifiedSurface
                            sharedSearchScope={resource}
                            sharedSearchToken={loadedToken}
                            filterPosition="right"
                        />
                    ) : resource.contentType === 'chatThread' ? (
                        <>
                            {hasAuthSession ? (
                                <div
                                    className={cn(
                                        'fixed top-2.5 bottom-2.5 left-0 w-70 mb-2 ml-2 z-121 pt-0 max-lg:hidden',
                                    )}
                                >
                                    <Card
                                        className={cn(
                                            'max-h-full overflow-hidden',
                                        )}
                                    >
                                        <CardPanel>
                                            <VisitedSharedLinksSection
                                                title="Visited Shared Links"
                                                links={visitedSharedLinks}
                                                loadState={
                                                    visitedSharedLinksLoadState
                                                }
                                                errorMessage={
                                                    visitedSharedLinksError
                                                }
                                                activeSharedResourceId={
                                                    resource.sharedResourceId
                                                }
                                                pendingSharedResourceId={
                                                    pendingVisitedSharedResourceId
                                                }
                                                deletingSharedResourceId={
                                                    deletingVisitedSharedResourceId
                                                }
                                                editingSharedResourceId={
                                                    editingVisitedSharedResourceId
                                                }
                                                savingSharedResourceId={
                                                    savingVisitedSharedResourceId
                                                }
                                                aliasDraft={
                                                    visitedLinkAliasDraft
                                                }
                                                onAliasDraftChange={
                                                    logic.setVisitedLinkAliasDraft
                                                }
                                                onOpenLink={
                                                    logic.openVisitedSharedLink
                                                }
                                                onStartEditingAlias={
                                                    logic.startEditingVisitedSharedLinkAlias
                                                }
                                                onCancelEditingAlias={
                                                    logic.cancelEditingVisitedSharedLinkAlias
                                                }
                                                onSaveAlias={
                                                    logic.saveVisitedSharedLinkAlias
                                                }
                                                onAliasKeyDown={
                                                    logic.handleVisitedLinkAliasKeyDown
                                                }
                                                onDeleteLink={
                                                    logic.deleteVisitedSharedLink
                                                }
                                            />
                                        </CardPanel>
                                    </Card>
                                </div>
                            ) : null}
                            <div
                                className={cn(
                                    'w-full max-w-270 min-h-dvh mx-auto pt-3 px-6 pb-6 box-border relative z-1',
                                )}
                            >
                                <AgentChatView
                                    displayContext="dashboard"
                                    isUnifiedSurface
                                    readOnly={
                                        !logic.canEditSharedChatThread(
                                            state,
                                            currentUserId,
                                        )
                                    }
                                    agentSessionId={
                                        logic.getSharedChatThreadEntity(state)
                                            ?.id ?? resource.sharedResourceId
                                    }
                                    sharedThreadEntities={resource.entities}
                                />
                            </div>
                        </>
                    ) : (
                        <ContentViewerPage
                            context={context}
                            sharedContentId={resource.contentId}
                            sharedPublicToken={loadedToken}
                            sharedResourceId={resource.sharedResourceId}
                            sharedToolMode="notes"
                        />
                    )}
                    {loadState === 'running' ? (
                        <div
                            className={cn(
                                'fixed inset-0 flex items-center justify-center pointer-events-none',
                                undefined,
                            )}
                            style={undefined}
                        >
                            <Spinner />
                        </div>
                    ) : null}
                </div>
            }
            <ConfirmationDialog logic={logic.plugins.confirmation} />
        </SharedResultSurface>
    )
}
const SharedPageHeroBackground: FC = () => {
    return <AnimatedLandingHeroIconMarqueeBackground opacity={1} />
}
