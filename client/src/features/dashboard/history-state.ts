import type { DashboardRoute } from './event-router'
import type { ColumnType } from './ui/dashboard-logic'

const DASHBOARD_HISTORY_STATE_KEY = 'memexDashboardRoute'

export type DashboardHistoryRouteState =
    | {
          kind: 'single'
          route: DashboardRoute
      }
    | {
          kind: 'split'
          primaryColumn: ColumnType
          secondaryColumn: ColumnType
          focusedColumn: ColumnType
      }

export type DashboardHistoryState = {
    [DASHBOARD_HISTORY_STATE_KEY]?: DashboardHistoryRouteState
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value != null && typeof value === 'object'
}

function normalizeDashboardRoute(value: unknown): DashboardRoute | null {
    if (value === 'ai-chat' || value === 'agent-chat') {
        return 'agent-chat'
    }

    if (
        value === 'search' ||
        value === 'notes' ||
        value === 'transcript' ||
        value === 'settings'
    ) {
        return value
    }

    return null
}

function normalizeColumnType(value: unknown): ColumnType | null {
    if (value === 'ai-chat' || value === 'agent-chat') {
        return 'agent-chat'
    }

    return value === 'search' ? 'search' : null
}

export function getDashboardHistoryRouteState(
    state: unknown,
): DashboardHistoryRouteState | null {
    if (!isRecord(state)) {
        return null
    }

    const routeState = state[DASHBOARD_HISTORY_STATE_KEY]
    if (!isRecord(routeState)) {
        return null
    }

    const route = normalizeDashboardRoute(routeState.route)
    if (routeState.kind === 'single' && route != null) {
        return {
            kind: 'single',
            route,
        }
    }

    const primaryColumn = normalizeColumnType(routeState.primaryColumn)
    const secondaryColumn = normalizeColumnType(routeState.secondaryColumn)
    const focusedColumn = normalizeColumnType(routeState.focusedColumn)
    if (
        routeState.kind === 'split' &&
        primaryColumn != null &&
        secondaryColumn != null &&
        secondaryColumn !== primaryColumn &&
        focusedColumn != null &&
        (focusedColumn === primaryColumn || focusedColumn === secondaryColumn)
    ) {
        return {
            kind: 'split',
            primaryColumn,
            secondaryColumn,
            focusedColumn,
        }
    }

    return null
}

export function withDashboardHistoryRouteState(
    currentState: unknown,
    routeState: DashboardHistoryRouteState,
): DashboardHistoryState & Record<string, unknown> {
    return {
        ...(isRecord(currentState) ? currentState : {}),
        [DASHBOARD_HISTORY_STATE_KEY]: routeState,
    }
}
