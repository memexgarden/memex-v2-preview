import type { DashboardDisplayContext } from '../action-bar/layout'
import {
    type DashboardEventCommand,
    type DashboardRouteRequest,
} from '../event-router'
import { type DashboardSearchStateCache } from '../state-cache'
import { ColumnType } from '../ui/dashboard-logic'
import { isAgentChatEditorCommandTarget } from '../editor-command-types'
import type { DashboardRoute } from '@/ui-scripts/types'

export function getInitialRouteFromDashboardEventCommands(
    commands: DashboardEventCommand[],
): DashboardRoute | undefined {
    for (const command of commands) {
        if (command.type === 'openRoute') {
            return command.request.route
        }
        if (command.type === 'showNotes' || command.type === 'viewNote') {
            return 'notes'
        }
        if (command.type === 'executeEditorCommand') {
            if (isAgentChatEditorCommandTarget(command.request.target)) {
                return 'agent-chat'
            }
            if (command.request.target === 'notes') {
                return 'notes'
            }
        }
        if (command.type === 'addMention') {
            return isAgentChatEditorCommandTarget(command.request.target)
                ? 'agent-chat'
                : 'notes'
        }
    }
    return undefined
}
export function normalizeDashboardRoutePathPrefix(
    prefix: string | undefined,
): string {
    const normalizedPrefix = (prefix ?? '/dashboard').replace(/\/+$/, '')
    return normalizedPrefix.length > 0 ? normalizedPrefix : '/dashboard'
}
function isDefaultDashboardRoutePathPrefix(
    prefix: string | undefined,
): boolean {
    return normalizeDashboardRoutePathPrefix(prefix) === '/dashboard'
}
export function isDashboardRoutePathname(params: {
    pathname: string
    routePathPrefix?: string
}): boolean {
    const normalizedPathname = params.pathname.replace(/\/+$/, '')
    const routePathPrefix = normalizeDashboardRoutePathPrefix(
        params.routePathPrefix,
    )
    return (
        normalizedPathname === routePathPrefix ||
        normalizedPathname.startsWith(`${routePathPrefix}/`) ||
        (isDefaultDashboardRoutePathPrefix(params.routePathPrefix) &&
            (normalizedPathname === '/search' ||
                normalizedPathname === '/ask' ||
                normalizedPathname.startsWith('/ask/')))
    )
}
export function getDashboardUrlPathForRoute(params: {
    route: DashboardRoute
    routePathPrefix?: string
}): string | null {
    const routePathPrefix = normalizeDashboardRoutePathPrefix(
        params.routePathPrefix,
    )
    if (params.route === 'search') {
        return `${routePathPrefix}/search`
    }
    if (params.route === 'agent-chat') {
        return `${routePathPrefix}/ask`
    }
    return null
}
export function getDashboardRouteFromUrlPathname(params: {
    pathname: string
    routePathPrefix?: string
}): DashboardRoute | null {
    const normalizedPathname = params.pathname.replace(/\/+$/, '')
    const routePathPrefix = normalizeDashboardRoutePathPrefix(
        params.routePathPrefix,
    )
    if (
        isDefaultDashboardRoutePathPrefix(params.routePathPrefix) &&
        normalizedPathname === '/search'
    ) {
        return 'search'
    }
    if (
        isDefaultDashboardRoutePathPrefix(params.routePathPrefix) &&
        (normalizedPathname === '/ask' ||
            normalizedPathname.startsWith('/ask/'))
    ) {
        return 'agent-chat'
    }
    if (normalizedPathname === `${routePathPrefix}/search`) {
        return 'search'
    }
    if (
        normalizedPathname === `${routePathPrefix}/ask` ||
        normalizedPathname === `${routePathPrefix}/ai-chat`
    ) {
        return 'agent-chat'
    }
    return null
}
export function getDashboardRouteFromCurrentUrl(
    context: DashboardDisplayContext | undefined,
    routePathPrefix?: string,
): DashboardRoute | undefined {
    if (
        context === 'sidebar' ||
        typeof window === 'undefined' ||
        !isDashboardRoutePathname({
            pathname: window.location.pathname,
            routePathPrefix,
        })
    ) {
        return undefined
    }
    return (
        getDashboardRouteFromUrlPathname({
            pathname: window.location.pathname,
            routePathPrefix,
        }) ?? undefined
    )
}
export function hasDashboardSearchSourceSelection(
    search: DashboardSearchStateCache,
): boolean {
    return search.selectedViewId != null || search.contentScope !== 'library'
}
export function getDashboardViewIdFromCurrentUrl(
    route: DashboardRoute | undefined,
    routePathPrefix?: string,
): string | undefined {
    if (
        (route != null && route !== 'search') ||
        typeof window === 'undefined' ||
        !isDashboardRoutePathname({
            pathname: window.location.pathname,
            routePathPrefix,
        })
    ) {
        return undefined
    }
    const viewId = new URLSearchParams(window.location.search)
        .get('viewId')
        ?.trim()
    return viewId ? viewId : undefined
}
export function getDashboardThreadRouteRequestFromCurrentUrl(
    route: DashboardRoute | undefined,
    routePathPrefix?: string,
):
    | Pick<DashboardRouteRequest, 'agentSessionId' | 'threadId' | 'messageId'>
    | undefined {
    if (
        route !== 'agent-chat' ||
        typeof window === 'undefined' ||
        !isDashboardRoutePathname({
            pathname: window.location.pathname,
            routePathPrefix,
        })
    ) {
        return undefined
    }
    const params = new URLSearchParams(window.location.search)
    const agentSessionId = params.get('agentSessionId')?.trim()
    const threadId =
        params.get('threadId')?.trim() || params.get('content_id')?.trim()
    if (!agentSessionId && !threadId) {
        return undefined
    }
    const rawMessageId = params.get('messageId')?.trim()
    const messageId =
        rawMessageId != null && rawMessageId.length > 0
            ? Number(rawMessageId)
            : undefined
    return {
        agentSessionId: agentSessionId || undefined,
        threadId: threadId || undefined,
        messageId: Number.isFinite(messageId) ? messageId : undefined,
    }
}
export type DashboardStackRoute = ColumnType | 'notes' | 'transcript'
export function isDashboardColumnStackRoute(
    route: DashboardRoute | DashboardStackRoute,
): route is ColumnType {
    return route === 'search' || route === 'agent-chat'
}
