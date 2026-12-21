import type { ComponentProps, FC } from 'react'
import { Button } from '@/features/core/ui/coss/button'
import { Empty } from '@/features/core/ui/coss/empty'
import { Input } from '@/features/core/ui/coss/input'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { useLogicState } from '@/features/core/logic/use-logic-state'
import { ContextSidebarShell } from '@/features/context-sidebar/ui'
import { ResponsiveListMenu } from '@/features/core/ui/components/responsive-list-menu'
import { PlusIcon, Trash2Icon } from '@/features/icons'
import { ThreadHistoryVirtualList } from './thread-history-list'
import {
    buildThreadHistoryListItems,
    type ThreadHistoryLogic,
} from './thread-history-logic'

type ContextSidebarMode = NonNullable<
    ComponentProps<typeof ContextSidebarShell>['mode']
>

export type AIChatHistorySidebarContentProps = {
    /** Touch input: the actions button shows without hover. */
    touchMode: boolean
    /** False when the surrounding sheet shows New chat in its title row. */
    showNewChatButton?: boolean
    /** Compact padding when rendered inside a mobile bottom sheet. */
    compactSheetLayout?: boolean
    /** The row whose actions menu is open, and its anchor. */
    threadMenu: { threadId: string; target: HTMLElement } | null
    menuPortalContainer?: ShadowRoot | null
    onOpenThreadMenu: (threadId: string, target: HTMLElement) => void
    onCloseThreadMenu: () => void
    /** The list's own Logic; the list subscribes to it, the chat view does not. */
    history: ThreadHistoryLogic
    activeThreadId?: string
    loadingThreadId?: string
    deletingThreadId?: string
    deleteErrorMessage: string | null
    isNewThreadDisabled: boolean
    onCreateNewThread: () => void
    onSelectThread: (threadId: string) => void
    onDeleteThread: (threadId: string) => void
}

export const AIChatHistorySidebar: FC<
    AIChatHistorySidebarContentProps & {
        isOpen: boolean
        mode: ContextSidebarMode
        isDockedInline: boolean
        onToggleOpen: () => void
        onMouseLeave?: () => void
    }
> = (props) => {
    return (
        <ContextSidebarShell
            displayContext={'dashboard'}
            filterPosition={'left'}
            isOpen={props.isOpen}
            mode={props.mode}
            isDockedInline={props.isDockedInline}
            borderRadius={'md'}
            outsideClickLayerTestId={
                'ai-chat-history-sidebar-outside-click-layer'
            }
            outsideClickIgnoreSelector={
                "[data-ai-chat-history-toggle='true'], [data-dashboard-mode-toggle='true']"
            }
            onToggleOpen={props.onToggleOpen}
            onMouseLeave={props.onMouseLeave}
        >
            <AIChatHistorySidebarContent {...props} />
        </ContextSidebarShell>
    )
}

export const AIChatHistorySidebarContent: FC<
    AIChatHistorySidebarContentProps
> = (props) => {
    const history = useLogicState(props.history)
    const errorMessage = history.loadError ?? props.deleteErrorMessage
    return (
        <div className={'flex flex-col flex-1 min-h-0'}>
            <div
                className={cn(
                    'flex flex-col gap-3',
                    props.compactSheetLayout ? 'px-0 pt-2' : 'pt-4 pr-4 pl-4',
                )}
            >
                {props.showNewChatButton !== false ? (
                    <Button
                        onClick={props.onCreateNewThread}
                        disabled={props.isNewThreadDisabled}
                        variant="default"
                        size="sm"
                        className={'w-full'}
                    >
                        <PlusIcon className="shrink-0" />
                        {'New chat'}
                    </Button>
                ) : null}
                <Input
                    value={history.query}
                    placeholder={'Search chats'}
                    onChange={(event) =>
                        props.history.setQuery(event.target.value)
                    }
                    onKeyDown={(event) => event.stopPropagation()}
                />
            </div>
            <ScrollArea className={'flex-1'}>
                <div
                    className={cn(
                        'flex flex-col gap-3',
                        props.compactSheetLayout
                            ? 'pt-3 px-0 pb-4'
                            : 'pt-3 pr-4 pb-4 pl-4',
                    )}
                >
                    {errorMessage != null ? (
                        <Empty>{errorMessage}</Empty>
                    ) : !history.hasCurrentPageScope &&
                      history.sections.allChats.loadState === 'success' &&
                      history.sections.allChats.threads.every(
                          (thread) =>
                              thread.id === history.threadHiddenDuringDeletion,
                      ) ? (
                        <Empty>
                            {history.query.trim().length === 0
                                ? 'No chat history yet'
                                : 'No chats found'}
                        </Empty>
                    ) : (
                        <ThreadHistoryVirtualList
                            history={props.history}
                            items={buildThreadHistoryListItems(history)}
                            scrollElement={history.scrollElement}
                            scrollMargin={history.scrollMargin}
                            activeThreadId={props.activeThreadId}
                            loadingThreadId={props.loadingThreadId}
                            deletingThreadId={props.deletingThreadId}
                            menuThreadId={props.threadMenu?.threadId}
                            touchMode={props.touchMode}
                            onSelectThread={props.onSelectThread}
                            onOpenThreadMenu={props.onOpenThreadMenu}
                        />
                    )}
                </div>
            </ScrollArea>
            {props.threadMenu != null ? (
                <ResponsiveListMenu
                    isOpen
                    items={[
                        {
                            id: 'delete',
                            label: 'Delete chat',
                            icon: Trash2Icon,
                            role: 'menuitem',
                            onClick: () => {
                                const threadId = props.threadMenu?.threadId
                                props.onCloseThreadMenu()
                                if (threadId != null)
                                    props.onDeleteThread(threadId)
                            },
                        },
                    ]}
                    targetRef={props.threadMenu.target}
                    placement="bottom-end"
                    ariaLabel={'Chat actions'}
                    portalContainer={props.menuPortalContainer}
                    onClose={props.onCloseThreadMenu}
                />
            ) : null}
        </div>
    )
}
