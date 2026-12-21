/** Backend access shared by the E2E prerequisite fixtures (see `fixtures.ts`). */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { backend as configuredBackend, type E2EBackend } from './project.ts'

/** An account that a fixture created for one test. */
export interface TestAccount {
    id: string
    email: string
    password: string
    name: string
}
export interface BackendProbe {
    /**
     * Rows of a table as the account sees them (row-level security applies),
     * with PostgREST filters such as `{ id: 'eq.<uuid>' }`.
     */
    rows<Row = Record<string, unknown>>(
        account: TestAccount,
        table: string,
        filters?: Record<string, string>,
    ): Promise<Row[]>
    /** Whether a password sign-in of the account succeeds right now. */
    canSignIn(
        account: Pick<TestAccount, 'email' | 'password'>,
    ): Promise<boolean>
}

export interface Session {
    access_token: string
    refresh_token: string
    expires_at: number
    expires_in: number
    token_type: string
    user: { id: string; email?: string }
}

interface BackendCredentials {
    backend: E2EBackend
    serviceRoleKey: string
    publishableKey: string
    workersUrl: string | null
    workerToken: string
}

let cachedCredentials: BackendCredentials | undefined
export const cachedSeededSessions = new Map<string, Session>()
export const seededAccountIds = new Set<string>()

export function credentials(): BackendCredentials {
    if (cachedCredentials) return cachedCredentials
    if (!configuredBackend) {
        throw new Error(
            'These fixtures need a launcher backend: set E2E_NAMESPACE (see testing/e2e/README.md).',
        )
    }
    const env: Record<string, string> = {}
    for (const line of readFileSync(configuredBackend.envFile, 'utf8').split(
        '\n',
    )) {
        const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
        if (match) env[match[1]!] = match[2]!.replace(/^(['"])(.*)\1$/, '$2')
    }
    const serviceRoleKey = env.MEMEX_SERVICE_ROLE_KEY || env.SERVICE_ROLE_KEY
    const publishableKey = env.MEMEX_PUBLISHABLE_KEY || env.MEMEX_ANON_KEY
    if (!serviceRoleKey || !publishableKey) {
        throw new Error(
            `${configuredBackend.envFile} has no service role or publishable key.`,
        )
    }
    let workersUrl: string | null = env.BACKGROUND_WORKERS_URL?.trim() || null
    if (!workersUrl) {
        const nsFile = join(
            dirname(configuredBackend.envFile),
            'namespace.json',
        )
        if (existsSync(nsFile)) {
            const parsed = JSON.parse(readFileSync(nsFile, 'utf8')) as {
                ports?: { workers?: number }
            }
            if (parsed.ports?.workers) {
                workersUrl = `http://127.0.0.1:${parsed.ports.workers}`
            }
        }
    }
    cachedCredentials = {
        backend: configuredBackend,
        serviceRoleKey,
        publishableKey,
        workersUrl,
        workerToken: env.BACKGROUND_WORKER_SERVICE_TOKEN?.trim() ?? '',
    }
    return cachedCredentials
}

export async function request<T>(
    path: string,
    init: RequestInit & { operation: string; timeoutMs?: number },
): Promise<{ status: number; body: T }> {
    const { backend } = credentials()
    const response = await fetch(new URL(path, backend.apiUrl), {
        ...init,
        redirect: 'error',
        signal: AbortSignal.timeout(init.timeoutMs ?? 30_000),
    })
    const text = await response.text()
    let body: unknown = text
    try {
        body = text ? JSON.parse(text) : null
    } catch {
        // Keep the text for the error message.
    }
    return { status: response.status, body: body as T }
}

export async function requireOk<T>(
    path: string,
    init: RequestInit & { operation: string; timeoutMs?: number },
): Promise<T> {
    const result = await request<T>(path, init)
    if (result.status < 200 || result.status >= 300) {
        throw new Error(
            `${init.operation} failed with status ${result.status}: ${JSON.stringify(result.body).slice(0, 300)}`,
        )
    }
    return result.body
}

export function serviceHeaders(): Record<string, string> {
    const { serviceRoleKey } = credentials()
    return {
        'x-memex-key': serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        'content-type': 'application/json',
    }
}

export async function passwordSession(
    account: Pick<TestAccount, 'email' | 'password'>,
): Promise<{ status: number; session: Session | null }> {
    const { publishableKey } = credentials()
    const result = await request<Session>(
        '/api/v1/auth/token?grant_type=password',
        {
            method: 'POST',
            headers: {
                'x-memex-key': publishableKey,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                email: account.email,
                password: account.password,
            }),
            operation: 'Password sign-in',
        },
    )
    return {
        status: result.status,
        session:
            result.status === 200 &&
            typeof result.body?.access_token === 'string'
                ? result.body
                : null,
    }
}

export async function signedInSession(account: TestAccount): Promise<Session> {
    if (account.id && seededAccountIds.has(account.id)) {
        const cached = cachedSeededSessions.get(account.id)
        if (cached && cached.expires_at * 1000 - Date.now() > 60_000) {
            return cached
        }
    }
    const { status, session } = await passwordSession(account)
    if (!session) {
        throw new Error(`Test account sign-in failed with status ${status}.`)
    }
    if (account.id && seededAccountIds.has(account.id)) {
        cachedSeededSessions.set(account.id, session)
    }
    return session
}

export const probe: BackendProbe = {
    async rows(account, table, filters = {}) {
        const session = await signedInSession(account)
        const { publishableKey } = credentials()
        const query = new URLSearchParams(filters).toString()
        return requireOk(
            `/api/v1/rest/${encodeURIComponent(table)}${query ? `?${query}` : ''}`,
            {
                method: 'GET',
                headers: {
                    'x-memex-key': publishableKey,
                    authorization: `Bearer ${session.access_token}`,
                },
                operation: `Read of ${table}`,
            },
        )
    },
    async canSignIn(account) {
        const { status, session } = await passwordSession(account)
        if (session) return true
        if (status === 400 || status === 401 || status === 403) return false
        throw new Error(`Password sign-in check failed with status ${status}.`)
    },
}

/**
 * Rows of a table that has no per-user read policy (for example the AI
 * runtime's `ai_runtime_executions` and `ai_runtime_connections`), read with
 * the namespace's service role. Post-action evidence only; always filter by
 * the account (`user_id: 'eq.<id>'`) or by an id the action produced.
 */
export async function serviceRows<Row = Record<string, unknown>>(
    table: string,
    filters: Record<string, string> = {},
): Promise<Row[]> {
    const query = new URLSearchParams(filters).toString()
    return requireOk(
        `/api/v1/rest/${encodeURIComponent(table)}${query ? `?${query}` : ''}`,
        {
            method: 'GET',
            headers: serviceHeaders(),
            operation: `Service read of ${table}`,
        },
    )
}

export async function userHeaders(
    account: TestAccount,
): Promise<Record<string, string>> {
    const session = await signedInSession(account)
    const { publishableKey } = credentials()
    return {
        'x-memex-key': publishableKey,
        authorization: `Bearer ${session.access_token}`,
        'content-type': 'application/json',
    }
}
