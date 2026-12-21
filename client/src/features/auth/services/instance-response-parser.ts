import { isResponseObject } from '@app/common/utils/response-object'

type ExpectedType = 'object' | 'string' | 'boolean' | 'array'
export interface ResponseIssue {
    data: unknown
    path: (string | number)[]
    expected: ExpectedType
    tooSmall?: 'array' | 'string'
}

class ResponseFields {
    readonly issues: ResponseIssue[] = []

    constructor(readonly fields: Record<string, unknown>) {}

    string(key: string, nonempty = false) {
        const value = this.fields[key]
        if (typeof value !== 'string' || (nonempty && !value.length))
            this.issues.push({
                data: value,
                path: [key],
                expected: 'string',
                tooSmall: value === '' ? 'string' : undefined,
            })
        return typeof value === 'string' ? value : undefined
    }

    optionalString(key: string) {
        return this.fields[key] === undefined ? undefined : this.string(key)
    }

    nullishString(key: string) {
        return this.fields[key] === null ? null : this.optionalString(key)
    }

    boolean(key: string) {
        const value = this.fields[key]
        if (typeof value !== 'boolean')
            this.issues.push({ data: value, path: [key], expected: 'boolean' })
        return typeof value === 'boolean' ? value : undefined
    }

    nonemptyStrings(key: string) {
        const value = this.fields[key]
        const strings: string[] = []
        if (!Array.isArray(value) || !value.length) {
            this.issues.push({
                data: value,
                path: [key],
                expected: 'array',
                tooSmall: Array.isArray(value) ? 'array' : undefined,
            })
        } else {
            for (const [index, item] of value.entries()) {
                if (typeof item === 'string' && item.length) strings.push(item)
                else
                    this.issues.push({
                        data: item,
                        path: [key, index],
                        expected: 'string',
                        tooSmall: item === '' ? 'string' : undefined,
                    })
            }
        }
        return strings
    }
}

async function parseResponse<T>(
    value: unknown,
    read: (fields: ResponseFields) => T,
) {
    const issues: ResponseIssue[] = []
    if (isResponseObject(value)) {
        const fields = new ResponseFields(value)
        const parsed = read(fields)
        if (!fields.issues.length) return parsed
        issues.push(...fields.issues)
    } else {
        issues.push({ data: value, path: [], expected: 'object' })
    }
    throw (await import('./instance-response-errors')).invalidInstanceResponse(
        issues,
    )
}

export const parseSessionTokens = (value: unknown) =>
    parseResponse(value, (fields) => ({
        access_token: fields.string('access_token', true)!,
        refresh_token: fields.string('refresh_token', true)!,
        ...('provider_token' in fields.fields && {
            provider_token: fields.nullishString('provider_token'),
        }),
        ...('provider_refresh_token' in fields.fields && {
            provider_refresh_token: fields.nullishString(
                'provider_refresh_token',
            ),
        }),
    }))

export const parseInstanceSettings = (value: unknown) =>
    parseResponse(value, (fields) => ({
        ...('memex_auth_provider' in fields.fields && {
            memex_auth_provider: fields.optionalString('memex_auth_provider'),
        }),
    }))

export const parseTwoFactorStatus = (value: unknown) =>
    parseResponse(value, (fields) => ({
        available: fields.boolean('available')!,
        enabled: fields.boolean('enabled')!,
        requiresPassword: fields.boolean('requiresPassword')!,
    }))

export const parseTwoFactorEnrollment = (value: unknown) =>
    parseResponse(value, (fields) => ({
        totpURI: fields.string('totpURI', true)!,
        backupCodes: fields.nonemptyStrings('backupCodes'),
    }))
