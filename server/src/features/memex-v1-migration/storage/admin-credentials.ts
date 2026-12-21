export interface MigrationAdminCredentialVerification {
    ok: boolean
    status: number | null
}

export interface MigrationAdminCredentialsStorageInterface {
    verifyServiceRoleCredentials(input: {
        token: string
        apiKey: string
        runId: unknown
    }): Promise<MigrationAdminCredentialVerification>
}

export class MigrationAdminCredentialsStorage implements MigrationAdminCredentialsStorageInterface {
    constructor(
        private readonly environment: Partial<
            Pick<NodeJS.ProcessEnv, 'MEMEX_API_URL'>
        >,
        private readonly fetchFn: typeof fetch = fetch,
    ) {}

    async verifyServiceRoleCredentials(input: {
        token: string
        apiKey: string
        runId: unknown
    }): Promise<MigrationAdminCredentialVerification> {
        if (!input.apiKey || !input.runId) {
            return { ok: false, status: null }
        }
        const headers: Record<string, string> = {
            'x-memex-key': input.apiKey,
            'content-type': 'application/json',
        }
        if (input.token) {
            headers.authorization = `Bearer ${input.token}`
        }
        const response = await this.fetchFn(
            new URL(
                '/api/v1/rest/rpc/get_migration_processing_summary',
                this.environment.MEMEX_API_URL,
            ),
            {
                method: 'POST',
                headers,
                body: JSON.stringify({ p_run_id: input.runId }),
            },
        ).catch(() => null)
        if (!response) return { ok: false, status: null }
        await response.arrayBuffer()
        return { ok: response.ok, status: response.status }
    }
}
