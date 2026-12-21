import { getContentIdForUrl } from '~/utils/page-interactions'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type { FunctionHandlerDeps } from '../../../functions/types'
import { ActionInputError } from './action-input-error'

export function requireUserId(deps: FunctionHandlerDeps): string {
    if (!deps.userId) throw new Error('User ID is required')
    return deps.userId
}

export async function invoke(params: {
    deps: FunctionHandlerDeps
    name: string
    input: Record<string, unknown>
}): Promise<unknown> {
    if (!params.deps.invokeRegisteredFunction) {
        throw new Error('Action execution is unavailable in this runtime')
    }
    return params.deps.invokeRegisteredFunction(params.name, params.input)
}

export function asRecord(value: unknown): Record<string, unknown> {
    return value != null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : {}
}

export function getOptionalString(
    value: unknown,
    field: string,
): string | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'string') {
        throw new ActionInputError(`${field} must be a string`)
    }
    return value
}

export function getRequiredString(value: unknown, field: string): string {
    const stringValue = getOptionalString(value, field)?.trim()
    if (!stringValue) throw new ActionInputError(`${field} is required`)
    return stringValue
}

export function getOptionalFiniteNumber(
    value: unknown,
    field: string,
): number | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new ActionInputError(`${field} must be a finite number`)
    }
    return value
}

export function getOptionalBoolean(
    value: unknown,
    field: string,
): boolean | undefined {
    if (value === undefined) return undefined
    if (typeof value !== 'boolean') {
        throw new ActionInputError(`${field} must be a boolean`)
    }
    return value
}

export function createAnnotationDocument(params: {
    text?: string
    referenceIds: string[]
}) {
    const content: Array<Record<string, unknown>> = params.referenceIds.map(
        (contentId) => ({
            type: 'memex-reference',
            attrs: { contentId },
        }),
    )
    if (params.text) {
        content.push({
            type: 'paragraph',
            content: [{ type: 'text', text: params.text }],
        })
    }

    return {
        type: 'doc',
        content,
    }
}

export function buildCreateAnnotationSaveInput(input: Record<string, unknown>) {
    const contentId =
        typeof input.contentId === 'string' && input.contentId.trim()
            ? input.contentId.trim()
            : undefined
    const url =
        typeof input.url === 'string' && input.url.trim()
            ? input.url.trim()
            : undefined

    if (Boolean(contentId) === Boolean(url)) {
        throw new Error('Provide exactly one of contentId or url')
    }

    const textRange =
        input.textRange === undefined ? undefined : asRecord(input.textRange)
    const timeRange =
        input.timeRange === undefined ? undefined : asRecord(input.timeRange)
    if (!textRange && !timeRange) {
        throw new Error('Provide at least one of textRange or timeRange')
    }

    const annotationText = getOptionalString(input.text, 'text')
    const isPrivate = getOptionalBoolean(input.private, 'private')
    const rootReferenceId = contentId ?? crypto.randomUUID()
    const selectorIds: string[] = []
    const unsavedReferences: Array<Record<string, unknown>> = []

    if (url) {
        unsavedReferences.push({
            clientReferenceId: rootReferenceId,
            entity: {
                id: crypto.randomUUID(),
                type: 'web',
                url,
                external_id: getContentIdForUrl(url),
                normalized_url: normalizeUrl(url),
            },
        })
    }

    if (textRange) {
        const quote = getRequiredString(textRange.quote, 'textRange.quote')
        const start = getOptionalFiniteNumber(
            textRange.start,
            'textRange.start',
        )
        const end = getOptionalFiniteNumber(textRange.end, 'textRange.end')
        if ((start === undefined) !== (end === undefined)) {
            throw new Error(
                'textRange.start and textRange.end must be provided together',
            )
        }
        if (
            start !== undefined &&
            (!Number.isInteger(start) ||
                start < 0 ||
                !Number.isInteger(end!) ||
                end! <= start)
        ) {
            throw new Error(
                'textRange offsets must be non-negative integers with end greater than start',
            )
        }

        const prefix = getOptionalString(textRange.prefix, 'textRange.prefix')
        const suffix = getOptionalString(textRange.suffix, 'textRange.suffix')
        const pageNumber = getOptionalFiniteNumber(
            textRange.pageNumber,
            'textRange.pageNumber',
        )
        const selectorId = crypto.randomUUID()
        selectorIds.push(selectorId)
        unsavedReferences.push({
            clientReferenceId: selectorId,
            entity: {
                id: selectorId,
                type: 'selector',
                selector_type: 'text_selector',
                target_id: rootReferenceId,
                quote,
                ...(start !== undefined ? { start, end } : {}),
                ...(prefix !== undefined ? { prefix } : {}),
                ...(suffix !== undefined ? { suffix } : {}),
                ...(pageNumber !== undefined
                    ? { page_number: pageNumber }
                    : {}),
                color: 1,
            },
        })
    }

    if (timeRange) {
        const startTime = getOptionalFiniteNumber(
            timeRange.startTime,
            'timeRange.startTime',
        )
        const endTime = getOptionalFiniteNumber(
            timeRange.endTime,
            'timeRange.endTime',
        )
        if (
            startTime === undefined ||
            endTime === undefined ||
            startTime < 0 ||
            endTime <= startTime
        ) {
            throw new Error(
                'timeRange requires non-negative startTime and endTime greater than startTime',
            )
        }

        const transcriptText = getOptionalString(
            timeRange.text,
            'timeRange.text',
        )
        const selectorId = crypto.randomUUID()
        selectorIds.push(selectorId)
        unsavedReferences.push({
            clientReferenceId: selectorId,
            entity: {
                id: selectorId,
                type: 'selector',
                selector_type: 'media_range',
                target_id: rootReferenceId,
                start_time: startTime,
                end_time: endTime,
                ...(transcriptText !== undefined
                    ? { text: transcriptText }
                    : {}),
                color: 1,
            },
        })
    }

    const annotationId = crypto.randomUUID()
    const referenceIds = [rootReferenceId, ...selectorIds]
    return {
        data: {
            id: annotationId,
            type: 'annotation',
            content: createAnnotationDocument({
                text: annotationText,
                referenceIds,
            }),
            text: annotationText ?? '',
            ...(isPrivate !== undefined ? { private: isPrivate } : {}),
            reference_content_ids: referenceIds,
            tag_ids: [],
            created_at: Date.now(),
            updated_at: Date.now(),
        },
        unsavedReferences,
    }
}
