import type { BackendDatabaseClient } from '../types/database'

export interface CloudFunctionServiceInterface {
    invoke(
        functionName: string,
        body: unknown,
        options?: { headers?: Record<string, string> },
    ): Promise<unknown>
    callInternal<Output = unknown>(
        options: InternalCallCloudFunctionOptions,
    ): Promise<Output>
}

export interface InternalCallCloudFunctionOptions {
    functionName: string
    data: unknown
    region?: string
    includeServiceRoleAuth?: boolean
    headers?: Record<string, string>
}

export class CloudFunctionService implements CloudFunctionServiceInterface {
    constructor(
        private readonly deps: {
            db: BackendDatabaseClient
            fetch: typeof globalThis.fetch
            baseUrl: string
            serviceRoleKey: string
        },
    ) {}

    async invoke(
        functionName: string,
        body: unknown,
        options?: { headers?: Record<string, string> },
    ): Promise<unknown> {
        const { data, error } = await this.deps.db.functions.invoke(
            functionName,
            { body: body as object, headers: options?.headers },
        )
        if (error) {
            throw error
        }
        return data ?? null
    }

    async callInternal<Output = unknown>(
        options: InternalCallCloudFunctionOptions,
    ): Promise<Output> {
        const { baseUrl, serviceRoleKey } = this.deps

        if (!baseUrl) {
            throw new Error('MEMEX_FUNCTIONS_URL or MEMEX_API_URL is not set')
        }

        const includeServiceRoleAuth = options.includeServiceRoleAuth ?? false
        if (includeServiceRoleAuth && !serviceRoleKey) {
            throw new Error(
                'MEMEX_SERVICE_ROLE_KEY environment variable is not set',
            )
        }

        const headers: Record<string, string> = {
            'Content-Type': 'application/json',
            ...(options.headers ?? {}),
        }
        if (includeServiceRoleAuth) {
            headers.Authorization = `Bearer ${serviceRoleKey}`
            headers['x-memex-key'] = serviceRoleKey
        }

        const response = await this.deps.fetch(
            `${baseUrl}/${options.functionName}`,
            {
                method: 'POST',
                headers,
                body: JSON.stringify(options.data),
            },
        )
        if (!response.ok) {
            const errorText = await response.text()
            throw new Error(
                `Cloud function ${options.functionName} failed: ${response.status} ${response.statusText}. ${errorText}`,
            )
        }

        return (await response.json()) as Output
    }
}
