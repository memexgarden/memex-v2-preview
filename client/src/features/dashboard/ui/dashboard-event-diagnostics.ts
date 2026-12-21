import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { normalizeDashboardEvent } from '../event-router'

export function isAskAiDebugEnabled(): boolean {
    return (
        (globalThis as typeof globalThis & { __MEMEX_DEBUG_ASK_AI?: boolean })
            .__MEMEX_DEBUG_ASK_AI === true ||
        globalThis.localStorage?.getItem('__MEMEX_DEBUG_ASK_AI') === 'true'
    )
}

export function normalizeDashboardEventWithDiagnostics({
    event,
    logger,
}: {
    event: Parameters<typeof normalizeDashboardEvent>[0]
    logger: LoggerServiceInterface
}): ReturnType<typeof normalizeDashboardEvent> {
    const commands = normalizeDashboardEvent(event)
    const [command] = commands
    if (
        event.type === 'dashboardMentionRequested' &&
        command?.type === 'executeEditorCommand' &&
        isAskAiDebugEnabled()
    ) {
        logger.debug('[AskAI][dashboard-event-router] mention normalized', {
            target: command.request.target,
            operationTypes: command.request.operations.map(({ type }) => type),
        })
    }
    return commands
}
