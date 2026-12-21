export const diagnosticOperators = [
    'eq',
    'in',
    'is_null',
    'gte',
    'lte',
] as const

export type DiagnosticOperator = (typeof diagnosticOperators)[number]

export interface DiagnosticFilter {
    column: string
    operator: DiagnosticOperator
    value?: string | number | boolean | null | Array<string | number | boolean>
}

export interface DiagnosticQuery {
    relation: string
    columns: string[]
    filters: DiagnosticFilter[]
    orderBy?: {
        column: string
        direction: 'asc' | 'desc'
    }
    limit?: number
}

export interface DiagnosticRelationPolicy {
    schema: string
    relation: string
    columns: string[]
    filterColumns: string[]
    orderColumns: string[]
    maxRows: number
    allowUnfiltered: boolean
}

export interface DiagnosticCapabilities {
    relations: Record<
        string,
        Pick<
            DiagnosticRelationPolicy,
            | 'columns'
            | 'filterColumns'
            | 'orderColumns'
            | 'maxRows'
            | 'allowUnfiltered'
        >
    >
}

export interface DiagnosticsGatewayConfig {
    port: number
    databaseUrl: string
    databaseCaCertificate: string
    expectedRole: string
    gatewayToken: string
    statementTimeoutMs: number
    maxRequestBytes: number
    maxResponseBytes: number
    relations: Record<string, DiagnosticRelationPolicy>
}

export function loadDiagnosticsGatewayConfig(
    environment: NodeJS.ProcessEnv = process.env,
): DiagnosticsGatewayConfig {
    const databaseUrl = required(environment, 'UI_E2E_DIAGNOSTICS_DATABASE_URL')
    const parsedDatabaseUrl = new URL(databaseUrl)
    const protocol = parsedDatabaseUrl.protocol
    if (protocol !== 'postgres:' && protocol !== 'postgresql:')
        throw new Error('UI_E2E_DIAGNOSTICS_DATABASE_URL must use PostgreSQL')
    if (
        ['sslmode', 'sslcert', 'sslkey', 'sslrootcert'].some((name) =>
            parsedDatabaseUrl.searchParams.has(name),
        )
    )
        throw new Error(
            'Database TLS options must come from UI_E2E_DIAGNOSTICS_DATABASE_CA_CERTIFICATE',
        )

    const gatewayToken = required(
        environment,
        'UI_E2E_DIAGNOSTICS_GATEWAY_TOKEN',
    )
    if (gatewayToken.length < 32)
        throw new Error(
            'UI_E2E_DIAGNOSTICS_GATEWAY_TOKEN must be at least 32 characters',
        )

    return {
        port: positiveInteger(environment.PORT ?? '8080', 'PORT', 65_535),
        databaseUrl,
        databaseCaCertificate: required(
            environment,
            'UI_E2E_DIAGNOSTICS_DATABASE_CA_CERTIFICATE',
        ).replace(/\\n/g, '\n'),
        expectedRole: identifier(
            required(environment, 'UI_E2E_DIAGNOSTICS_DATABASE_ROLE'),
            'UI_E2E_DIAGNOSTICS_DATABASE_ROLE',
        ),
        gatewayToken,
        statementTimeoutMs: positiveInteger(
            environment.UI_E2E_DIAGNOSTICS_STATEMENT_TIMEOUT_MS ?? '5000',
            'UI_E2E_DIAGNOSTICS_STATEMENT_TIMEOUT_MS',
            30_000,
        ),
        maxRequestBytes: positiveInteger(
            environment.UI_E2E_DIAGNOSTICS_MAX_REQUEST_BYTES ?? '16384',
            'UI_E2E_DIAGNOSTICS_MAX_REQUEST_BYTES',
            65_536,
        ),
        maxResponseBytes: positiveInteger(
            environment.UI_E2E_DIAGNOSTICS_MAX_RESPONSE_BYTES ?? '65536',
            'UI_E2E_DIAGNOSTICS_MAX_RESPONSE_BYTES',
            262_144,
        ),
        relations: relationPolicies(
            required(environment, 'UI_E2E_DIAGNOSTICS_RELATIONS'),
        ),
    }
}

export function capabilities(
    policies: Record<string, DiagnosticRelationPolicy>,
): DiagnosticCapabilities {
    return {
        relations: Object.fromEntries(
            Object.entries(policies).map(([alias, policy]) => [
                alias,
                {
                    columns: policy.columns,
                    filterColumns: policy.filterColumns,
                    orderColumns: policy.orderColumns,
                    maxRows: policy.maxRows,
                    allowUnfiltered: policy.allowUnfiltered,
                },
            ]),
        ),
    }
}

function relationPolicies(
    value: string,
): Record<string, DiagnosticRelationPolicy> {
    const parsed: unknown = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('UI_E2E_DIAGNOSTICS_RELATIONS must be a JSON object')

    const entries = Object.entries(parsed)
    if (entries.length === 0)
        throw new Error('UI_E2E_DIAGNOSTICS_RELATIONS cannot be empty')

    return Object.fromEntries(
        entries.map(([alias, raw]) => {
            identifier(alias, 'diagnostic relation alias')
            if (!raw || typeof raw !== 'object' || Array.isArray(raw))
                throw new Error(
                    `Diagnostic relation ${alias} must be an object`,
                )
            const policy = raw as Record<string, unknown>
            const schema = identifier(policy.schema, `${alias}.schema`)
            if (
                ['auth', 'storage', 'vault'].includes(schema) ||
                schema.startsWith('pg_')
            )
                throw new Error(
                    `Diagnostic relation ${alias} uses a prohibited schema`,
                )
            const columns = identifiers(policy.columns, `${alias}.columns`)
            const filterColumns = identifiers(
                policy.filterColumns,
                `${alias}.filterColumns`,
            )
            const orderColumns = policy.orderColumns
                ? identifiers(policy.orderColumns, `${alias}.orderColumns`)
                : []
            const allowedColumns = new Set(columns)
            if (
                [...filterColumns, ...orderColumns].some(
                    (column) => !allowedColumns.has(column),
                )
            ) {
                throw new Error(
                    `Diagnostic relation ${alias} can only filter or order by selectable columns`,
                )
            }
            return [
                alias,
                {
                    schema,
                    relation: identifier(policy.relation, `${alias}.relation`),
                    columns,
                    filterColumns,
                    orderColumns,
                    maxRows: optionalPositiveInteger(
                        policy.maxRows,
                        `${alias}.maxRows`,
                        100,
                        500,
                    ),
                    allowUnfiltered: policy.allowUnfiltered === true,
                },
            ]
        }),
    )
}

function identifiers(value: unknown, name: string): string[] {
    if (
        !Array.isArray(value) ||
        value.length === 0 ||
        !value.every((item) => typeof item === 'string')
    ) {
        throw new Error(`${name} must be a non-empty string array`)
    }
    const values = value.map((item) => identifier(item, name))
    if (new Set(values).size !== values.length)
        throw new Error(`${name} cannot contain duplicates`)
    return values
}

function identifier(value: unknown, name: string): string {
    if (typeof value !== 'string' || !/^[a-z_][a-z0-9_]*$/.test(value))
        throw new Error(`${name} must be a lowercase PostgreSQL identifier`)
    return value
}

function positiveInteger(value: string, name: string, maximum: number): number {
    const parsed = Number(value)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum)
        throw new Error(`${name} must be between 1 and ${maximum}`)
    return parsed
}

function optionalPositiveInteger(
    value: unknown,
    name: string,
    fallback: number,
    maximum: number,
): number {
    if (value === undefined) return fallback
    if (
        !Number.isInteger(value) ||
        Number(value) < 1 ||
        Number(value) > maximum
    )
        throw new Error(`${name} must be between 1 and ${maximum}`)
    return Number(value)
}

function required(environment: NodeJS.ProcessEnv, name: string): string {
    const value = environment[name]
    if (!value?.trim()) throw new Error(`${name} is required`)
    return value.trim()
}
