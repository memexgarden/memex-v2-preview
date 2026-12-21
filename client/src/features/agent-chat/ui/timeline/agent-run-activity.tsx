import {
    Accordion,
    AccordionItem,
    AccordionPanel,
    AccordionTrigger,
} from '@/features/core/ui/coss/accordion'
import { Button } from '@/features/core/ui/coss/button'
import {
    Collapsible,
    CollapsiblePanel,
    CollapsibleTrigger,
} from '@/features/core/ui/coss/collapsible'
import { cn } from '@/features/core/ui/coss/lib/utils'
import { MarkdownContent } from '@/features/search/ui/result-cards/utils'
import type { AgentRunApproval } from '@app/common/features/agent-runs/types'
import { SourceIcon } from '@/features/icons/source-icon'
import { ActivityShimmerOverlay } from './activity-shimmer'
import type { IconSource } from '@/features/icons/types'
import type {
    AgentChatState,
    AgentChatTimelineItem,
} from '../../utils/agent-chat-state'
import {
    BookmarkIcon,
    BotIcon,
    BrainIcon,
    ChevronDownIcon,
    ChevronRightIcon,
    FileIcon,
    LinkIcon,
    SearchIcon,
    Share2Icon,
    TagIcon,
    type AppIcon,
} from '@/features/icons'

type AgentToolCallTimelineItem = Extract<
    AgentChatTimelineItem,
    { type: 'tool_call' }
>

type AgentProgressTimelineItem = Extract<
    AgentChatTimelineItem,
    { type: 'progress' }
>

type AgentActivityTimelineItem =
    | AgentToolCallTimelineItem
    | AgentProgressTimelineItem

export const AgentRunActivity = (props: {
    agentChat: AgentChatState
    activityNowMs: number
    isStreaming: boolean
    /** True from the frame the first answer token renders in this row. */
    hasAnswerText: boolean
    isHistoryExpanded: boolean
    expandedSectionIds: Record<string, boolean>
    optimisticReadContentIds: string[]
    isTranscribingPostVideo: boolean
    approvalActionSelections: Record<string, string[]>
    decidingApprovalIds: Record<string, boolean>
    onApprove: (approval: AgentRunApproval) => void
    onReject: (approval: AgentRunApproval) => void
    onToggleAction: (params: {
        approval: AgentRunApproval
        actionId: string
        isSelected: boolean
    }) => void
    onToggleHistory: () => void
    onToggleSection: (sectionId: string) => void
}) => {
    const currentRunId = props.agentChat.run?.id
    const pendingApprovals = props.agentChat.pendingApprovals.filter(
        (approval) => !currentRunId || approval.agentRunId === currentRunId,
    )
    const pendingApprovalIds = new Set(
        pendingApprovals.map((approval) => approval.id),
    )
    const activityItems = props.agentChat.timeline.filter(
        (item): item is AgentActivityTimelineItem =>
            isAgentActivityTimelineItem(item) &&
            (!currentRunId || item.event.agentRunId === currentRunId) &&
            (item.type !== 'tool_call' ||
                !pendingApprovalIds.has(
                    getAgentActivityPayloadString(
                        item.event.payload,
                        'approvalId',
                    ) ?? '',
                )),
    )
    const actionStages = getAgentToolCallStages(activityItems)
    const hasReadContentEvent = actionStages.some(
        (stage) => stage.toolName === 'get_content_entities',
    )
    const hasCompletedReadContent = actionStages.some(
        (stage) =>
            stage.status === 'completed' &&
            stage.toolName === 'get_content_entities',
    )
    const hasAssistantResponse = props.agentChat.timeline.some(
        (item) =>
            item.type === 'assistant_message' &&
            item.text.trim().length > 0 &&
            (currentRunId == null ||
                item.id === `assistant-message:${currentRunId}`),
    )
    const shouldShowGeneratingAnswers =
        hasCompletedReadContent &&
        props.agentChat.connectionStatus === 'streaming' &&
        !hasAssistantResponse
    const visibleActionStages =
        (props.optimisticReadContentIds.length > 0 ||
            props.isTranscribingPostVideo) &&
        !hasReadContentEvent
            ? [
                  {
                      id: `optimistic-read-content:${props.optimisticReadContentIds.join(',')}`,
                      title: props.isTranscribingPostVideo
                          ? 'Transcribing post video'
                          : 'Read content',
                      status: 'running' as const,
                      toolName: 'get_content_entities',
                      progress: [],
                  },
                  ...actionStages,
              ]
            : actionStages
    const displayedActionStages = shouldShowGeneratingAnswers
        ? [
              ...visibleActionStages,
              {
                  id: `generating-answers:${currentRunId ?? 'current'}`,
                  title: 'Thinking',
                  status: 'running' as const,
                  toolName: undefined,
                  progress: [],
              },
          ]
        : visibleActionStages

    const isWorking =
        props.isStreaming ||
        props.agentChat.connectionStatus === 'starting' ||
        props.agentChat.connectionStatus === 'streaming' ||
        props.agentChat.connectionStatus === 'reconnecting'
    const completedActionStages = displayedActionStages.filter(
        (stage) => stage.status !== 'running',
    )
    const currentActionStage =
        hasAssistantResponse || props.hasAnswerText
            ? undefined
            : (displayedActionStages
                  .toReversed()
                  .find((stage) => stage.status === 'running') ??
              (isWorking
                  ? {
                        id: `thinking:${currentRunId ?? 'current'}`,
                        title: 'Thinking',
                        status: 'running' as const,
                        toolName: undefined,
                        progress: [],
                    }
                  : undefined))
    const hasActivity =
        props.agentChat.run != null ||
        isWorking ||
        completedActionStages.length > 0

    if (!hasActivity && pendingApprovals.length === 0) {
        return null
    }
    const durationLabel = `${isWorking ? 'Working for' : 'Worked for'} ${formatAgentActivityDuration(
        {
            run: props.agentChat.run,
            activityStartedAt: props.agentChat.activityStartedAt,
            activityCompletedAt: props.agentChat.activityCompletedAt,
            events: props.agentChat.events,
            nowMs: props.activityNowMs,
            isWorking,
        },
    )}`

    return (
        <Collapsible
            open={props.isHistoryExpanded}
            onOpenChange={props.onToggleHistory}
        >
            <div
                data-testid={'agent-chat-activity'}
                className={
                    'group/timeline-row grid grid-cols-1 w-full min-w-0 gap-2 pt-0 pb-2 text-sm text-muted-foreground'
                }
            >
                <div
                    className={
                        'flex min-h-10 items-center border-b border-border/60 pb-2 sm:min-h-9'
                    }
                >
                    <CollapsibleTrigger
                        disabled={completedActionStages.length === 0}
                        render={
                            <Button
                                variant="ghost"
                                size="sm"
                                className="-ms-2.5"
                            />
                        }
                    >
                        <span className="tabular-nums">{durationLabel}</span>
                        {completedActionStages.length > 0 &&
                            (props.isHistoryExpanded ? (
                                <ChevronDownIcon />
                            ) : (
                                <ChevronRightIcon />
                            ))}
                    </CollapsibleTrigger>
                </div>
                <CollapsiblePanel>
                    {completedActionStages.length > 0 && (
                        <Accordion
                            multiple
                            value={completedActionStages
                                .filter(
                                    (stage) =>
                                        props.expandedSectionIds[stage.id] ===
                                        true,
                                )
                                .map((stage) => stage.id)}
                            onValueChange={(value) => {
                                const changedStage = completedActionStages.find(
                                    (stage) =>
                                        value.includes(stage.id) !==
                                        (props.expandedSectionIds[stage.id] ===
                                            true),
                                )
                                if (changedStage)
                                    props.onToggleSection(changedStage.id)
                            }}
                            className={'w-full min-w-0'}
                        >
                            {completedActionStages.map((stage) => {
                                const header = (
                                    <span className="flex min-w-0 items-center gap-1.5">
                                        <span className="flex size-5 shrink-0 items-center justify-center">
                                            <SourceIcon
                                                icon={getAgentToolCallIcon(
                                                    stage,
                                                )}
                                                filled={
                                                    getAgentToolCallIcon(
                                                        stage,
                                                    ) === TagIcon
                                                }
                                                size={'16px'}
                                            />
                                        </span>
                                        <span
                                            data-testid={'agent-chat-tool-call'}
                                            className={
                                                'flex flex-1 items-baseline gap-1 min-w-0 overflow-hidden'
                                            }
                                        >
                                            <span
                                                className={
                                                    'flex-initial min-w-0 overflow-hidden text-ellipsis whitespace-nowrap'
                                                }
                                            >
                                                {stage.title}
                                            </span>
                                            {stage.metadata && (
                                                <span
                                                    className={
                                                        'flex-auto min-w-0 overflow-hidden text-ellipsis whitespace-nowrap'
                                                    }
                                                >
                                                    {stage.metadata}
                                                </span>
                                            )}
                                        </span>
                                    </span>
                                )
                                return (
                                    <AccordionItem
                                        key={stage.id}
                                        value={stage.id}
                                        className={'min-w-0'}
                                    >
                                        {stage.progress.length > 0 ? (
                                            <>
                                                <AccordionTrigger
                                                    aria-label={getAgentToolCallAriaLabel(
                                                        stage,
                                                    )}
                                                    className="min-w-0 gap-1.5 py-1 font-normal"
                                                >
                                                    {header}
                                                </AccordionTrigger>
                                                <AccordionPanel className="ms-6 min-w-0 wrap-anywhere">
                                                    <MarkdownContent
                                                        text={stage.progress.join(
                                                            '',
                                                        )}
                                                        query={''}
                                                        hideImages
                                                    />
                                                </AccordionPanel>
                                            </>
                                        ) : (
                                            <h3
                                                className="py-1 font-normal"
                                                aria-label={getAgentToolCallAriaLabel(
                                                    stage,
                                                )}
                                            >
                                                {header}
                                            </h3>
                                        )}
                                    </AccordionItem>
                                )
                            })}
                        </Accordion>
                    )}
                </CollapsiblePanel>
                {currentActionStage && (
                    <div
                        data-testid={'agent-chat-tool-call'}
                        aria-label={getAgentToolCallAriaLabel(
                            currentActionStage,
                        )}
                        className={
                            'relative w-fit max-w-full min-w-0 overflow-hidden text-sm leading-relaxed'
                        }
                    >
                        <AgentLiveStageContent
                            stage={currentActionStage}
                            shine={
                                getAgentToolCallIcon(currentActionStage) !==
                                BrainIcon
                            }
                        />
                        {getAgentToolCallIcon(currentActionStage) ===
                            BrainIcon && (
                            <ActivityShimmerOverlay>
                                <AgentLiveStageContent
                                    stage={currentActionStage}
                                    highlighted
                                />
                            </ActivityShimmerOverlay>
                        )}
                    </div>
                )}
                {pendingApprovals.map((approval) => {
                    const selectedActionIds = new Set(
                        props.approvalActionSelections[approval.id] ??
                            approval.requestedActions.map(
                                (action) => action.actionId,
                            ),
                    )
                    const isDeciding =
                        props.decidingApprovalIds[approval.id] === true

                    return (
                        <div
                            key={approval.id}
                            className={'grid grid-cols-1 gap-2 pt-2 border-t'}
                        >
                            <span>Approval required</span>
                            <div className={'flex flex-wrap gap-1'}>
                                {approval.requestedActions.map((action) => (
                                    <Button
                                        key={action.actionId}
                                        aria-pressed={selectedActionIds.has(
                                            action.actionId,
                                        )}
                                        disabled={isDeciding}
                                        onClick={() =>
                                            props.onToggleAction({
                                                approval,
                                                actionId: action.actionId,
                                                isSelected:
                                                    !selectedActionIds.has(
                                                        action.actionId,
                                                    ),
                                            })
                                        }
                                        variant="ghost"
                                        size="sm"
                                        className="h-auto min-h-8 max-w-full sm:h-auto sm:min-h-7"
                                    >
                                        <span className="my-0.5 min-w-0 text-start whitespace-normal wrap-anywhere">
                                            {action.title}
                                        </span>
                                    </Button>
                                ))}
                            </div>
                            <div className={'flex flex-wrap gap-2'}>
                                <Button
                                    disabled={
                                        isDeciding ||
                                        selectedActionIds.size === 0
                                    }
                                    onClick={() => props.onApprove(approval)}
                                    variant="default"
                                    size="sm"
                                >
                                    {'Approve selected'}
                                </Button>
                                <Button
                                    disabled={isDeciding}
                                    onClick={() => props.onReject(approval)}
                                    variant="outline"
                                    size="sm"
                                >
                                    {'Reject'}
                                </Button>
                            </div>
                        </div>
                    )
                })}
            </div>
        </Collapsible>
    )
}

function isAgentActivityTimelineItem(
    item: AgentChatTimelineItem,
): item is AgentActivityTimelineItem {
    return item.type === 'progress' || item.type === 'tool_call'
}

function getAgentToolCallStatusLabel(
    status: 'running' | 'completed' | 'failed',
): string {
    switch (status) {
        case 'running':
            return 'Running'
        case 'completed':
            return 'Done'
        case 'failed':
            return 'Failed'
    }
}

function getAgentToolCallTitle(item: AgentToolCallTimelineItem): string {
    const actionId = getAgentToolCallActionId(item.event.payload)
    const actionTitle = getAgentActivityPayloadString(
        item.event.payload,
        'actionTitle',
    )

    if (actionId) {
        return actionTitle?.toLowerCase() === 'execute action'
            ? formatActionId(actionId)
            : (actionTitle ?? formatActionId(actionId))
    }

    return (
        actionTitle ??
        formatActionId(
            getAgentActivityPayloadString(item.event.payload, 'toolName'),
        )
    )
}

type AgentToolCallStage = {
    id: string
    title: string
    status: 'running' | 'completed' | 'failed'
    toolName?: string
    metadata?: string
    startedToolActivityVersion?: number
    progress: string[]
}

function getAgentToolCallStages(
    activityItems: AgentActivityTimelineItem[],
): AgentToolCallStage[] {
    const stages: AgentToolCallStage[] = []
    const pendingStagesByKey = new Map<string, AgentToolCallStage[]>()

    for (const item of activityItems) {
        if (item.type === 'progress') {
            const text = getAgentActivityPayloadString(
                item.event.payload,
                'text',
            )
            if (!text) {
                continue
            }
            const toolActivityVersion = getAgentActivityPayloadNumber(
                item.event.payload,
                'toolActivityVersion',
            )
            const stage =
                stages
                    .toReversed()
                    .find(
                        (candidate) =>
                            toolActivityVersion != null &&
                            candidate.startedToolActivityVersion != null &&
                            candidate.startedToolActivityVersion <=
                                toolActivityVersion,
                    ) ?? stages[stages.length - 1]
            if (stage) {
                stage.progress.push(text)
            } else {
                stages.push({
                    id: item.id,
                    title: 'Thinking',
                    status: 'completed',
                    progress: [text],
                })
            }
            continue
        }

        const key =
            getAgentActivityPayloadString(item.event.payload, 'toolCallId') ??
            getAgentActivityPayloadString(item.event.payload, 'actionId') ??
            getAgentActivityPayloadString(item.event.payload, 'toolName') ??
            item.id

        if (item.event.eventType === 'tool_call_started') {
            const stage = {
                id: item.id,
                title: getAgentToolCallTitle(item),
                status: 'running' as const,
                toolName: getAgentActivityPayloadString(
                    item.event.payload,
                    'toolName',
                ),
                metadata: getAgentToolCallMetadata(item.event.payload),
                startedToolActivityVersion: getAgentActivityPayloadNumber(
                    item.event.payload,
                    'toolActivityVersion',
                ),
                progress: [],
            }
            stages.push(stage)
            pendingStagesByKey.set(key, [
                ...(pendingStagesByKey.get(key) ?? []),
                stage,
            ])
            continue
        }

        const [pendingStage, ...remainingStages] =
            pendingStagesByKey.get(key) ?? []
        if (pendingStage) {
            pendingStage.status =
                item.event.payload.ok === false ? 'failed' : 'completed'
            pendingStagesByKey.set(key, remainingStages)
            continue
        }

        stages.push({
            id: item.id,
            title: getAgentToolCallTitle(item),
            status: item.event.payload.ok === false ? 'failed' : 'completed',
            toolName: getAgentActivityPayloadString(
                item.event.payload,
                'toolName',
            ),
            metadata: getAgentToolCallMetadata(item.event.payload),
            startedToolActivityVersion: getAgentActivityPayloadNumber(
                item.event.payload,
                'toolActivityVersion',
            ),
            progress: [],
        })
    }

    return stages
}

function formatActionId(actionId: string | undefined): string {
    if (!actionId) {
        return 'Memex action'
    }

    return actionId
        .split('.')
        .toReversed()
        .join(' ')
        .replaceAll('_', ' ')
        .replace(/\b\w/g, (character) => character.toUpperCase())
}

function getAgentToolCallAriaLabel(stage: AgentToolCallStage): string {
    const metadata = stage.metadata ? `, ${stage.metadata}` : ''
    return `${stage.title}${metadata}: ${getAgentToolCallStatusLabel(stage.status)}`
}

function getAgentToolCallActionId(
    payload: Record<string, unknown>,
): string | undefined {
    return (
        getAgentActivityPayloadString(payload, 'actionId') ??
        getAgentActivityPayloadString(payload, 'action_id') ??
        getAgentActivityPayloadString(
            getAgentToolCallInvocationInput(payload) ?? {},
            'actionId',
        ) ??
        getAgentActivityPayloadString(
            getAgentToolCallInvocationInput(payload) ?? {},
            'action_id',
        )
    )
}

function getAgentToolCallMetadata(
    payload: Record<string, unknown>,
): string | undefined {
    const actionId = getAgentToolCallActionId(payload)
    const invocationInput = getAgentToolCallInvocationInput(payload)
    const actionInput =
        actionId && getAgentActivityPayloadRecord(invocationInput, 'input')
            ? getAgentActivityPayloadRecord(invocationInput, 'input')
            : invocationInput
    const inputPreview = getAgentToolCallInputPreview(actionInput)
    const callName =
        actionId ?? getAgentActivityPayloadString(payload, 'toolName')

    return [callName, inputPreview].filter(Boolean).join(' · ') || undefined
}

function getAgentToolCallInvocationInput(
    payload: Record<string, unknown>,
): Record<string, unknown> | undefined {
    const toolInvocation = getAgentActivityPayloadRecord(
        payload,
        'toolInvocation',
    )

    return (
        getAgentActivityPayloadRecord(payload, 'input') ??
        getAgentActivityPayloadRecord(payload, 'args') ??
        getAgentActivityPayloadRecord(payload, 'arguments') ??
        getAgentActivityPayloadRecord(toolInvocation, 'input') ??
        getAgentActivityPayloadRecord(toolInvocation, 'args') ??
        getAgentActivityPayloadRecord(toolInvocation, 'arguments')
    )
}

const AGENT_TOOL_CALL_PREVIEW_KEYS = [
    'query',
    'queries',
    'tagName',
    'name',
    'title',
    'url',
    'contentId',
    'contentEntityId',
    'viewId',
    'limit',
] as const

function getAgentToolCallInputPreview(
    input: Record<string, unknown> | undefined,
): string | undefined {
    if (!input) return undefined

    const previewParts: string[] = []
    for (const key of AGENT_TOOL_CALL_PREVIEW_KEYS) {
        const value = formatAgentToolCallPreviewValue(input[key])
        if (!value) continue

        previewParts.push(`${key}: ${value}`)
        if (previewParts.length === 2) break
    }

    return previewParts.join(' · ') || undefined
}

function formatAgentToolCallPreviewValue(value: unknown): string | undefined {
    if (typeof value === 'string') {
        const normalized = value.trim().replace(/\s+/g, ' ')
        if (!normalized) return undefined
        return normalized.length > 56
            ? `${normalized.slice(0, 53)}…`
            : normalized
    }
    if (typeof value === 'number' || typeof value === 'boolean') {
        return String(value)
    }
    if (Array.isArray(value) && value.length > 0) {
        const values = value
            .slice(0, 2)
            .map(formatAgentToolCallPreviewValue)
            .filter((item): item is string => Boolean(item))
        if (values.length > 0) {
            return `${values.join(', ')}${value.length > 2 ? ', …' : ''}`
        }
        return `${value.length} items`
    }
    return undefined
}

/**
 * The running stage row. Port of T3 Code's LiveActivityContent
 * (apps/web/src/components/chat/TimelineWorkGroupRows.tsx): "Thinking" gets
 * the sweeping overlay, a running tool step a shine across its label.
 */
const AgentLiveStageContent = (props: {
    stage: AgentToolCallStage
    highlighted?: boolean
    shine?: boolean
}) => (
    <div
        className={cn(
            'flex min-h-6 w-full min-w-0 items-center gap-1.5',
            props.highlighted ? 'text-foreground' : 'text-muted-foreground',
        )}
    >
        <span className={'flex size-5 shrink-0 items-center justify-center'}>
            <SourceIcon
                icon={getAgentToolCallIcon(props.stage)}
                filled={getAgentToolCallIcon(props.stage) === TagIcon}
                size={'16px'}
            />
        </span>
        <h3
            className={cn(
                'flex min-w-0 items-baseline gap-1 overflow-hidden',
                props.shine && 'live-tool-shine',
            )}
        >
            <span
                className={
                    'flex-initial min-w-0 overflow-hidden text-ellipsis whitespace-nowrap'
                }
            >
                {props.stage.title}
            </span>
            {props.stage.metadata && (
                <span
                    className={
                        'flex-auto min-w-0 overflow-hidden text-ellipsis whitespace-nowrap'
                    }
                >
                    {props.stage.metadata}
                </span>
            )}
        </h3>
    </div>
)

function getAgentToolCallIcon(stage: AgentToolCallStage): AppIcon {
    const action = `${stage.toolName ?? ''} ${stage.title}`.toLowerCase()

    if (action.includes('thinking')) return BrainIcon
    if (/(search|find|query|list)/.test(action)) return SearchIcon
    if (/(read|get content|content entity)/.test(action)) return FileIcon
    if (/(save|write|create)/.test(action)) return BookmarkIcon
    if (action.includes('tag')) return TagIcon
    if (/(share|send|export)/.test(action)) return Share2Icon
    if (/(reference|link|url)/.test(action)) return LinkIcon

    return BotIcon
}

function formatAgentActivityDuration(params: {
    run: AgentChatState['run']
    activityStartedAt: AgentChatState['activityStartedAt']
    activityCompletedAt: AgentChatState['activityCompletedAt']
    events: AgentChatState['events']
    nowMs: number
    isWorking: boolean
}): string {
    const runId = params.run?.id ?? params.events.at(-1)?.agentRunId
    const runEvents = params.events.filter(
        (event) => !runId || event.agentRunId === runId,
    )
    const startedAt =
        params.activityStartedAt ??
        params.run?.startedAt ??
        runEvents.find(
            (event) =>
                event.eventType === 'status' &&
                event.payload.status === 'running',
        )?.createdAt ??
        runEvents.find((event) => event.eventType === 'user_message')
            ?.createdAt ??
        runEvents[0]?.createdAt ??
        params.run?.createdAt
    const parsedStartMs = startedAt ? Date.parse(startedAt) : Number.NaN
    const startMs = Number.isNaN(parsedStartMs) ? params.nowMs : parsedStartMs
    const endMs = params.isWorking
        ? params.nowMs
        : Date.parse(
              params.activityCompletedAt ??
                  params.run?.completedAt ??
                  runEvents.findLast((event) => event.eventType === 'completed')
                      ?.createdAt ??
                  params.run?.updatedAt ??
                  runEvents.at(-1)?.createdAt ??
                  params.run?.createdAt ??
                  '',
          )
    const elapsedSeconds = Math.max(
        0,
        Math.floor(
            ((Number.isNaN(endMs) ? params.nowMs : endMs) - startMs) / 1000,
        ),
    )
    const minutes = Math.floor(elapsedSeconds / 60)
    const seconds = elapsedSeconds % 60

    return minutes > 0 ? `${minutes}m ${seconds}s` : `${seconds}s`
}

function getAgentActivityPayloadString(
    payload: Record<string, unknown>,
    key: string,
): string | undefined {
    const value = payload[key]
    return typeof value === 'string' && value.trim() ? value : undefined
}

function getAgentActivityPayloadNumber(
    payload: Record<string, unknown>,
    key: string,
): number | undefined {
    const value = payload[key]
    return typeof value === 'number' && Number.isFinite(value)
        ? value
        : undefined
}

function getAgentActivityPayloadRecord(
    payload: Record<string, unknown> | undefined,
    key: string,
): Record<string, unknown> | undefined {
    const value = payload?.[key]
    return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : undefined
}
