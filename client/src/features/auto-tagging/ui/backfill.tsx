import { ScrollArea } from '@/features/core/ui/coss/scroll-area'
import { useOverlay } from '@/features/core/ui/components/overlay'
import { Card } from '@/features/core/ui/coss/card'

import { EmptyTitle } from '@/features/core/ui/coss/empty'
import { EmptyDescription } from '@/features/core/ui/coss/empty'
import { Button } from '@/features/core/ui/coss/button'

import { Alert, AlertDescription } from '@/features/core/ui/coss/alert'
import { Empty } from '@/features/core/ui/coss/empty'

import { Spinner } from '@/features/core/ui/coss/spinner'
import { cn } from '@/features/core/ui/coss/lib/utils'

import type { FC } from 'react'

import { Dialog, DialogPopup } from '@/features/core/ui/coss/dialog'
import { TagPickerPillList } from '@/features/core/ui/components/tag-picker-pill-list'
import type { AutoTaggingRuleEntity } from '@app/common/features/page-interactions/types'
import type {
    AutoTaggingBackfillQueueItem,
    AutoTaggingConditionExpression,
} from '@app/common/features/auto-tagging/types'
import { useUIContext } from '@/ui-scripts/context-provider'
import { useLogic } from '@/features/core/logic/use-logic'
import { AutoTagBackfillQueueLogic } from './backfill-logic'
import {
    BotIcon,
    CheckIcon,
    ChevronLeftIcon,
    ChevronRightIcon,
    CircleHelpIcon,
    PlusIcon,
    XIcon,
} from '@/features/icons'

function collectAiPromptNodes(
    expression: AutoTaggingConditionExpression | null | undefined,
): Array<{ prompt: string }> {
    if (!expression) {
        return []
    }
    if (expression.type === 'aiPrompt') {
        return [{ prompt: expression.prompt }]
    }
    if (expression.type === 'not') {
        return collectAiPromptNodes(expression.child)
    }
    if (expression.type === 'group') {
        return expression.children.flatMap(collectAiPromptNodes)
    }
    return []
}

export function getRuleAiCostLabel(
    rule: AutoTaggingRuleEntity | null,
): string | null {
    if (!rule) {
        return null
    }

    const promptNodes = collectAiPromptNodes(rule.condition_expression)
    if (promptNodes.length === 0 && rule.ai_prompt?.trim()) {
        promptNodes.push({ prompt: rule.ai_prompt.trim() })
    }
    if (promptNodes.length === 0) {
        return null
    }
    return 'Uses your connected AI subscription'
}

function formatQueueRunDate(item: AutoTaggingBackfillQueueItem) {
    const value = item.finishedAt ?? item.updatedAt ?? item.createdAt
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) {
        return null
    }

    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(date)
}

function getQueueAutoTagPills(item: AutoTaggingBackfillQueueItem) {
    return item.ruleName
        .split(',')
        .map((tagName) => tagName.trim())
        .filter((tagName) => tagName.length > 0)
        .map((tagName) => ({
            id: `${item.requestId}-${tagName}`,
            name: tagName,
            created_at: Date.parse(item.createdAt),
            updated_at: Date.parse(item.updatedAt),
        }))
}

export const AutoTagBackfillQueuePanel: FC<{
    isOpen: boolean
    onClose: () => void
    onAddAutoTag: () => void
}> = ({ isOpen, onClose, onAddAutoTag }) => {
    const context = useUIContext()
    const logicInputs1 = { context, isOpen }
    const { logic, state } = useLogic({
        LogicClass: AutoTagBackfillQueueLogic,
        deps: { browserWindow: window, bgModules: context.bgModules },
        inputs: logicInputs1,
        onError: (error) =>
            context.bgModules.errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: 'Auto-tagging backfill queue Logic lifecycle',
                    errorClass: 'yellow',
                },
            }),
    })

    const dialogOverlay1 = useOverlay({
        kind: 'dialog',
        isOpen,
        onClose: onClose,
        documentSurface: context.shadowRoot != null ? 'injected' : 'owned',
    })
    if (!isOpen) {
        return null
    }

    const shouldShowPagination = state.pageIndex > 0 || state.hasNextPage

    return (
        <Dialog {...dialogOverlay1.rootProps} {...dialogOverlay1.modalProps}>
            <DialogPopup
                portalProps={dialogOverlay1.portalProps}
                {...dialogOverlay1.popupProps}
                {...dialogOverlay1.focusProps}
                className="max-w-280"
                showCloseButton={false}
                aria-label={'Auto-tagging queue'}
            >
                <div
                    data-feature-part={'BackfillSurface'}
                    className="flex flex-col min-h-0 overflow-hidden"
                    style={{ height: 'min(760px, calc(100vh - 48px))' }}
                >
                    <div
                        data-feature-part={'BackfillHeader'}
                        className={cn(
                            'flex items-center justify-between gap-4 py-4 px-4',
                            undefined,
                        )}
                    >
                        <div
                            data-feature-part={'QueueTitleActions'}
                            className={cn(
                                'flex items-center gap-6 min-w-0',
                                undefined,
                            )}
                        >
                            <h2
                                data-feature-part={'BackfillTitle'}
                                className={cn('m-0', undefined)}
                            >
                                Queue
                            </h2>
                            <Button
                                onClick={logic.handleHelpClick}
                                loading={state.helpState === 'running'}
                                aria-label="Need help"
                                variant="default"
                                size="sm"
                            >
                                <CircleHelpIcon className="shrink-0" />
                                {'Need help'}
                            </Button>
                        </div>
                        <div
                            data-feature-part={'QueueHeaderActions'}
                            className={cn(
                                'flex-none flex items-center gap-2',
                                undefined,
                            )}
                        >
                            {shouldShowPagination ? (
                                <>
                                    <Button
                                        disabled={
                                            state.pageIndex === 0 ||
                                            state.loadState === 'loading'
                                        }
                                        onClick={logic.previousPage}
                                        variant="outline"
                                        size="sm"
                                    >
                                        <ChevronLeftIcon className="shrink-0" />
                                        {'Previous'}
                                    </Button>
                                    <div className="text-muted-foreground">
                                        Page {state.pageIndex + 1}
                                    </div>
                                    <Button
                                        disabled={
                                            !state.hasNextPage ||
                                            state.loadState === 'loading'
                                        }
                                        onClick={logic.nextPage}
                                        variant="outline"
                                        size="sm"
                                    >
                                        <ChevronRightIcon className="shrink-0" />
                                        {'Next'}
                                    </Button>
                                </>
                            ) : null}
                            <Button
                                aria-label="Close auto-tagging queue"
                                onClick={onClose}
                                variant="ghost"
                                size="icon-sm"
                            >
                                <XIcon className="shrink-0" />
                            </Button>
                        </div>
                    </div>
                    {state.helpError ? (
                        <Alert variant="error" className="mx-4 mt-4 w-auto">
                            <AlertDescription>
                                Could not open support chat: {state.helpError}
                            </AlertDescription>
                        </Alert>
                    ) : null}
                    <ScrollArea
                        data-feature-part={'QueueBody'}
                        className={'flex flex-col flex-auto'}
                    >
                        <div className={'flex flex-col py-2 px-0'}>
                            {state.loadState === 'loading' ? (
                                <Empty
                                    data-feature-part={'CenteredState'}
                                    className={cn(
                                        'min-h-24 flex items-center justify-center',
                                        undefined,
                                    )}
                                >
                                    <Spinner
                                        className="size-4"
                                        role="status"
                                        aria-label="Loading"
                                    />
                                </Empty>
                            ) : null}
                            {state.errorMessage ? (
                                <Alert
                                    data-feature-part={'BackfillError'}
                                    className={cn('', undefined)}
                                    variant="warning"
                                >
                                    {state.errorMessage}
                                </Alert>
                            ) : null}
                            {state.items.map((item) => {
                                const runDate = formatQueueRunDate(item)
                                const autoTagPills = getQueueAutoTagPills(item)

                                return (
                                    <div
                                        key={item.requestId}
                                        data-auto-tagging-backfill-content-id={
                                            item.contentEntityId
                                        }
                                        data-auto-tagging-backfill-status={
                                            item.overallStatus
                                        }
                                        data-feature-part={'QueueGridRow'}
                                        className={cn(
                                            'flex gap-3.5 items-center py-2.5 px-4',
                                            cn(undefined),
                                        )}
                                    >
                                        <div
                                            data-feature-part={'QueueStateCell'}
                                            className={cn(
                                                'w-12 shrink-0 flex items-center',
                                                undefined,
                                            )}
                                        >
                                            {item.overallStatus ===
                                            'completed' ? (
                                                <span
                                                    data-feature-part={
                                                        'QueueStateIcon'
                                                    }
                                                    className={cn(
                                                        'w-6 h-6 inline-flex items-center justify-center',
                                                        undefined,
                                                    )}
                                                >
                                                    <CheckIcon
                                                        size="16px"
                                                        className="shrink-0"
                                                        role="img"
                                                        aria-label="Auto-tagging finished"
                                                    />
                                                </span>
                                            ) : item.overallStatus ===
                                              'failed' ? (
                                                <span
                                                    data-feature-part={
                                                        'QueueStateIcon'
                                                    }
                                                    className={cn(
                                                        'w-6 h-6 inline-flex items-center justify-center',
                                                        undefined,
                                                    )}
                                                >
                                                    <XIcon
                                                        size="16px"
                                                        className="shrink-0"
                                                        role="img"
                                                        aria-label="Auto-tagging failed"
                                                    />
                                                </span>
                                            ) : null}
                                        </div>
                                        <div
                                            data-feature-part={'QueueTitle'}
                                            className={cn(
                                                'min-w-0 flex-2 overflow-hidden text-ellipsis',
                                                undefined,
                                            )}
                                        >
                                            {item.contentTitle}
                                        </div>
                                        <div
                                            data-feature-part={'QueuePills'}
                                            className={cn(
                                                'min-w-0 flex-1',
                                                undefined,
                                            )}
                                        >
                                            <TagPickerPillList
                                                tags={autoTagPills}
                                                showTrigger={false}
                                                isDisabled
                                            />
                                        </div>
                                        <div
                                            data-feature-part={'QueueText'}
                                            className={cn(
                                                cn(
                                                    'min-w-0 flex-1 overflow-hidden text-ellipsis',
                                                    undefined,
                                                ),
                                                'text-muted-foreground',
                                            )}
                                        >
                                            {runDate ?? '-'}
                                        </div>
                                    </div>
                                )
                            })}
                            {state.loadState === 'ready' &&
                            state.items.length === 0 ? (
                                <AutoTaggingEmptyPlaceholder
                                    onAddAutoTag={onAddAutoTag}
                                />
                            ) : null}
                        </div>
                    </ScrollArea>
                </div>
            </DialogPopup>
        </Dialog>
    )
}

export const AutoTaggingEmptyPlaceholder: FC<{
    onAddAutoTag: () => void
}> = ({ onAddAutoTag }) => {
    return (
        <Empty
            data-feature-part={'AutoTaggingEmptyState'}
            className={cn('flex-auto min-h-0 flex-col', undefined)}
        >
            <BotIcon size={'32px'} className="shrink-0" />
            <EmptyTitle
                data-feature-part={'AutoTaggingEmptyTitle'}
                className={cn('max-w-90 mt-1 mr-0 mb-0 ml-0', undefined)}
            >
                Auto-Tag your library
            </EmptyTitle>
            <EmptyDescription
                data-feature-part={'AutoTaggingEmptySubtitle'}
                className={cn('max-w-105 mt-0 mr-0 mb-1 ml-0', undefined)}
            >
                Find the needles in the haystack and save the hassle tagging
                things with smart rules
            </EmptyDescription>
            <Button variant={'default'} size={'sm'} onClick={onAddAutoTag}>
                <PlusIcon className="shrink-0" />
                {'Add Auto-Tag'}
            </Button>
        </Empty>
    )
}
