import {
    isPersistedContentEntityType,
    type PersistedContentEntityType,
} from '@app/common/features/content-entity-types/types'
import { isRecord } from './utils/is-record'

export type ResultTemplateContentType = Exclude<
    PersistedContentEntityType,
    'selector'
>

export type ResultTemplateMode = 'embed' | 'custom'

export interface ResultTemplateSetting {
    mode: ResultTemplateMode
    template: string
}

export type ResultTemplateSettings = Partial<
    Record<ResultTemplateContentType, ResultTemplateSetting>
>

export interface ResultTemplatesConfig {
    templates: ResultTemplateSettings
}

export type ResultTemplateMetadata = Record<string, unknown>

export const DEFAULT_RESULT_TEMPLATE_SETTING: ResultTemplateSetting = {
    mode: 'embed',
    template: '',
}

export function isResultTemplateContentType(
    value: unknown,
): value is ResultTemplateContentType {
    return isPersistedContentEntityType(value) && value !== 'selector'
}

export function normalizeResultTemplateSetting(
    value: unknown,
): ResultTemplateSetting {
    if (!isRecord(value)) {
        return { ...DEFAULT_RESULT_TEMPLATE_SETTING }
    }

    return {
        mode: value.mode === 'custom' ? 'custom' : 'embed',
        template: typeof value.template === 'string' ? value.template : '',
    }
}

export function normalizeResultTemplateSettings(
    value: unknown,
): ResultTemplateSettings {
    if (!isRecord(value)) {
        return {}
    }

    const settings: ResultTemplateSettings = {}
    for (const [contentType, setting] of Object.entries(value)) {
        if (!isResultTemplateContentType(contentType)) {
            continue
        }

        settings[contentType] = normalizeResultTemplateSetting(setting)
    }

    return settings
}

export function getResultTemplateSetting(
    settings: ResultTemplateSettings,
    contentType: ResultTemplateContentType,
): ResultTemplateSetting {
    return settings[contentType] ?? { ...DEFAULT_RESULT_TEMPLATE_SETTING }
}
