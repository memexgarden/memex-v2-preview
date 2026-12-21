import type { AuthSessionPayload } from '@app/common/features/auth/services/types'
import type {
    SaveContentInput,
    SaveContentOutput,
} from '@app/common/features/page-interactions/cloud-functions/types'
import { base64ToDataUrl } from '@app/common/utils/blob-utils'
import {
    buildNativeSaveContentEntityRequestBody,
    buildNativeSaveImageUrlRequestBody,
} from '../utils/native-save-content-entity-request'

export interface WelcomeCloudSaveParams {
    url: string
    functionsUrl: string
    publishableKey: string
    authSession: AuthSessionPayload
    timeoutMs?: number
}

export interface WelcomeCloudImageResult {
    kind: 'image'
    value: string
    fileName?: string
    mimeType: string
}

export interface WelcomeCloudServiceInterface {
    savePageAnnotation(
        params: Omit<WelcomeCloudSaveParams, 'url'>,
        body: SaveContentInput,
    ): Promise<SaveContentOutput>
    saveContentEntity(params: WelcomeCloudSaveParams): Promise<{
        ok: true
        processingRequestId: string
    }>
    saveSharedImageUrl(
        params: WelcomeCloudSaveParams,
    ): Promise<WelcomeCloudImageResult | null>
}

function buildFunctionUrl(
    functionsUrl: string,
    name = 'save-content-entity',
): string {
    const normalizedBaseUrl = functionsUrl.replace(/\/$/, '')
    return normalizedBaseUrl.endsWith('/api/v1/functions')
        ? `${normalizedBaseUrl}/${name}`
        : `${normalizedBaseUrl}/api/v1/functions/${name}`
}

async function readError(response: Response): Promise<{
    message?: string
    errorCode?: string
}> {
    const bodyText = await response.text().catch(() => '')
    if (!bodyText.trim()) {
        return {}
    }
    try {
        const parsed = JSON.parse(bodyText) as Record<string, unknown>
        const message = [
            parsed.message,
            parsed.error,
            parsed.details,
            parsed.msg,
        ].find(
            (value): value is string =>
                typeof value === 'string' && value.trim().length > 0,
        )
        return {
            message: message?.trim(),
            errorCode:
                typeof parsed.errorCode === 'string'
                    ? parsed.errorCode
                    : undefined,
        }
    } catch {
        return { message: bodyText.trim().slice(0, 500) }
    }
}

export class WelcomeCloudService implements WelcomeCloudServiceInterface {
    constructor(private readonly fetch: typeof globalThis.fetch) {}

    async savePageAnnotation(
        params: Omit<WelcomeCloudSaveParams, 'url'>,
        body: SaveContentInput,
    ): Promise<SaveContentOutput> {
        const response = await this.request(params, body, 'Mobile saved page')
        return response.json()
    }

    async saveContentEntity(params: WelcomeCloudSaveParams): Promise<{
        ok: true
        processingRequestId: string
    }> {
        const controller = params.timeoutMs ? new AbortController() : undefined
        const timeout = controller
            ? setTimeout(() => controller.abort(), params.timeoutMs)
            : undefined
        try {
            const response = await this.request(
                params,
                buildNativeSaveContentEntityRequestBody(params.url),
                'Mobile native save',
                'save-content-entity',
                controller?.signal,
            )
            const result: unknown = await response.json().catch(() => null)
            if (!result || typeof result !== 'object') {
                throw new Error(
                    '[Mobile native save] save-content-entity receipt response was not JSON',
                )
            }
            const ok = Reflect.get(result, 'ok')
            const processingRequestId = Reflect.get(
                result,
                'processingRequestId',
            )
            if (ok !== true || typeof processingRequestId !== 'string') {
                throw new Error(
                    '[Mobile native save] save-content-entity receipt missing processingRequestId',
                )
            }
            return { ok: true, processingRequestId }
        } catch (error) {
            if (controller?.signal.aborted) {
                throw new Error(
                    'Sending this link timed out. The link is still saved on this device. Retry when you have a connection.',
                )
            }
            throw error
        } finally {
            if (timeout) clearTimeout(timeout)
        }
    }

    async saveSharedImageUrl(
        params: WelcomeCloudSaveParams,
    ): Promise<WelcomeCloudImageResult | null> {
        const response = await this.request(
            params,
            buildNativeSaveImageUrlRequestBody(params.url),
            'Mobile native image save',
        )
        const result: unknown = await response.json().catch(() => null)
        if (!result || typeof result !== 'object') {
            throw new Error(
                '[Mobile native image save] save-content-entity response was not JSON',
            )
        }
        const fetchedImage = Reflect.get(result, 'fetchedImage')
        if (!fetchedImage || typeof fetchedImage !== 'object') {
            return null
        }
        const bytesBase64 = Reflect.get(fetchedImage, 'bytesBase64')
        const mimeType = Reflect.get(fetchedImage, 'mimeType')
        const fileName = Reflect.get(fetchedImage, 'fileName')
        if (
            typeof bytesBase64 !== 'string' ||
            typeof mimeType !== 'string' ||
            !mimeType.startsWith('image/')
        ) {
            return null
        }
        return {
            kind: 'image',
            value: base64ToDataUrl(bytesBase64, mimeType),
            fileName: typeof fileName === 'string' ? fileName : undefined,
            mimeType,
        }
    }

    private async request(
        params: Omit<WelcomeCloudSaveParams, 'url'>,
        body: unknown,
        errorLabel: string,
        functionName = 'save-content-entity',
        signal?: AbortSignal,
    ): Promise<Response> {
        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.authSession.accessToken}`,
        }
        const anonKey = params.publishableKey.trim()
        if (anonKey && !anonKey.startsWith('mx_publishable_')) {
            headers['x-memex-key'] = anonKey
        }
        const response = await this.fetch(
            buildFunctionUrl(params.functionsUrl, functionName),
            {
                method: 'POST',
                headers,
                body: JSON.stringify(body),
                signal,
            },
        )
        if (response.ok) {
            return response
        }
        const { message, errorCode } = await readError(response)
        const statusText = response.statusText ? ` ${response.statusText}` : ''
        const error = new Error(
            `[${errorLabel}] ${functionName} failed (${response.status}${statusText})${message ? `: ${message}` : ''}`,
        )
        if (errorCode) {
            ;(error as Error & { errorCode?: string }).errorCode = errorCode
        }
        throw error
    }
}
