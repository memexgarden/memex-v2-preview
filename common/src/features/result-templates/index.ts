import type { ResultTemplateMetadata } from './types'
import { isRecord } from './utils/is-record'

export {
    type ResultTemplateContentType,
    type ResultTemplateMode,
    type ResultTemplateSetting,
    type ResultTemplateSettings,
    type ResultTemplatesConfig,
    type ResultTemplateMetadata,
    DEFAULT_RESULT_TEMPLATE_SETTING,
    isResultTemplateContentType,
    normalizeResultTemplateSetting,
    normalizeResultTemplateSettings,
    getResultTemplateSetting,
} from './types'

const TEMPLATE_PLACEHOLDER_PATTERN =
    /{{\s*(?:metadata\.)?([a-zA-Z0-9_.-]+)\s*}}/g

export function renderMarkdownTemplate(
    template: string,
    metadata: ResultTemplateMetadata,
): string {
    return template.replace(
        TEMPLATE_PLACEHOLDER_PATTERN,
        (_match, rawPath: string) =>
            stringifyTemplatePlaceholderValue(metadata, rawPath),
    )
}

export function stringifyTemplatePlaceholderValue(
    metadata: ResultTemplateMetadata,
    path: string,
): string {
    const value = getTemplateNestedValue(metadata, path)

    if (value == null) {
        return ''
    }

    if (isTagPlaceholderPath(path) && Array.isArray(value)) {
        return value
            .filter((entry): entry is string => typeof entry === 'string')
            .map(formatTemplateTag)
            .filter((tag) => tag.length > 0)
            .join(' ')
    }

    if (Array.isArray(value)) {
        const hasOnlyScalarValues = value.every(
            (entry) => entry == null || typeof entry !== 'object',
        )
        return hasOnlyScalarValues
            ? value.filter((entry) => entry != null).join(', ')
            : JSON.stringify(value)
    }

    if (typeof value === 'object') {
        return JSON.stringify(value)
    }

    return String(value)
}

function isTagPlaceholderPath(path: string): boolean {
    const leaf = path.split('.').at(-1)
    return leaf === 'tags' || leaf === 'tag_names'
}

function formatTemplateTag(value: string): string {
    const tag = value.trim()
    if (tag.length === 0) {
        return ''
    }
    if (tag.startsWith('[[') && tag.endsWith(']]')) {
        return tag
    }
    if (/\s/.test(tag)) {
        return `[[${tag.replace(/^#+/, '')}]]`
    }

    return tag.startsWith('#') ? tag : `#${tag}`
}

export function getTemplateNestedValue(
    metadata: ResultTemplateMetadata,
    path: string,
): unknown {
    return path.split('.').reduce<unknown>((currentValue, segment) => {
        if (!isRecord(currentValue)) {
            return undefined
        }

        return currentValue[segment]
    }, metadata)
}
