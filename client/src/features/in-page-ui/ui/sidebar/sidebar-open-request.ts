import type { ExtUIEvent } from '@/ui-scripts/types'
import {
    getPromptTemplateContent,
    getPromptTemplateTextFromContent,
} from '@app/common/features/prompt-templates/utils'
import type { PromptTemplate } from '@app/common/features/prompt-templates/storage/types'
import type { Tab } from '../../types'
import type { DashboardRoute } from '@/features/dashboard/event-router'

export function resolveRequestedTab(
    tab: Extract<ExtUIEvent, { type: 'sidebarOpen' }>['tab'],
    queryMode: 'search' | 'ask',
): Tab | undefined {
    if (tab == null) {
        return undefined
    }
    if (tab === 'summarize' || tab === 'agent-chat') {
        return 'agent-chat'
    }
    if (tab === 'ask-search') {
        return queryMode === 'ask' ? 'agent-chat' : 'search'
    }
    return tab as Tab
}

export function resolveRequestedTabFromRoute(
    route: Extract<ExtUIEvent, { type: 'sidebarOpen' }>['route'],
    queryMode: 'search' | 'ask',
): Tab | undefined {
    if (route == null) {
        return undefined
    }
    if (route === 'agent-chat') {
        return 'agent-chat'
    }
    if (route === 'transcript') {
        return 'reader'
    }
    if (route === 'notes' || route === 'search') {
        return route
    }
    return undefined
}

export function getDefaultPromptTextFromTemplates(
    templates: PromptTemplate[],
): string | null {
    const defaultTemplate = [...templates].sort(
        (a, b) => a.orderPos - b.orderPos,
    )[0]
    if (!defaultTemplate) {
        return null
    }

    return (
        getPromptTemplateTextFromContent(
            getPromptTemplateContent(defaultTemplate),
        ).trim() || null
    )
}

/** Shift-click customizes the Ask AI prompt only for a signed-in person. */
export function canCustomizeAskAI(user: unknown): boolean {
    const account = user as
        | { id?: string | null; isAnonymous?: boolean }
        | null
        | undefined
    return account?.id != null && account.isAnonymous !== true
}

export const getDashboardInitialRouteForSidebarState = (
    tab: Tab,
    queryMode: 'search' | 'ask',
): DashboardRoute | undefined => {
    if (tab === 'ask-search') {
        return queryMode === 'ask' ? 'agent-chat' : 'search'
    }

    if (tab === 'reader' || tab === 'videoTranscript') {
        return 'transcript'
    }

    if (tab === 'agent-chat' || tab === 'notes' || tab === 'search') {
        return tab
    }

    return undefined
}
