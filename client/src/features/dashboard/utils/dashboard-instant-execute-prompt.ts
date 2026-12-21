import { PromptTemplatesBackgroundRemoteInterface } from '@/features/prompt-templates/background/types'
import { ASK_INSTANT_EXECUTE_FALLBACK_PROMPT } from '../event-router'
import type { ExtUIEvent } from '@/ui-scripts/types'
import {
    getPromptTemplateTextFromContent,
    getPromptTemplateContent,
} from '@app/common/features/prompt-templates/utils'
import { type PromptTemplate } from '@app/common/features/prompt-templates/storage/types'
import { isRecord } from './dashboard-entity-guards'

function getDefaultPromptTextFromTemplates(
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
async function resolveDefaultInstantExecutePrompt(
    promptTemplates: PromptTemplatesBackgroundRemoteInterface | undefined,
): Promise<string> {
    try {
        const cachedTemplates =
            (await promptTemplates?.getCachedPromptTemplates?.()) ?? []
        return (
            getDefaultPromptTextFromTemplates(cachedTemplates) ??
            ASK_INSTANT_EXECUTE_FALLBACK_PROMPT
        )
    } catch {
        return ASK_INSTANT_EXECUTE_FALLBACK_PROMPT
    }
}
export async function withDefaultInstantExecutePrompt(
    event: ExtUIEvent,
    promptTemplates: PromptTemplatesBackgroundRemoteInterface | undefined,
): Promise<ExtUIEvent> {
    if (!isRecord(event) || event.type !== 'dashboardMentionRequested') {
        return event
    }
    const eventRecord = event as Record<string, unknown>
    const request = isRecord(eventRecord.request)
        ? eventRecord.request
        : eventRecord
    if (
        request.target !== 'agent-chat' ||
        request.instantExecute !== true ||
        (typeof request.instantExecutePrompt === 'string' &&
            request.instantExecutePrompt.trim().length > 0)
    ) {
        return event
    }
    const instantExecutePrompt =
        await resolveDefaultInstantExecutePrompt(promptTemplates)
    if (isRecord(eventRecord.request)) {
        return {
            ...event,
            request: {
                ...eventRecord.request,
                instantExecutePrompt,
            },
        } as ExtUIEvent
    }
    return {
        ...event,
        instantExecutePrompt,
    } as ExtUIEvent
}
