/* global process, fetch, AbortSignal */
import { Buffer } from 'node:buffer'
import { provisionServiceCredentials } from './instance-credentials.mjs'

const DEFAULT_RAILWAY_API_URL = 'https://backboard.railway.com/graphql/v2'

// Dependency order for variable upserts and redeploys: migrate runs first to
// apply schema migrations and provision database role SCRAM verifiers.
const SETUP_SERVICE_ORDER = [
    'migrate',
    'object-storage',
    'qdrant',
    'rest',
    'realtime',
    'memex-gateway',
    'memex-core',
    'memex-auth',
    'memex-storage-gateway',
    'functions-always-on',
    'functions-serverless',
    'memex-workers',
    'memex-provider-runtime',
    'memex-caddy',
]

// Canonical owners for harvesting already-set readable credentials when adding
// a new service to an existing project, avoiding confusion with scoped keys.
const EXISTING_SECRET_OWNERS = [
    [
        'memex-gateway',
        [
            'ANON_KEY',
            'SERVICE_ROLE_KEY',
            'MEMEX_PUBLISHABLE_KEY',
            'MEMEX_SECRET_KEY',
            'ANON_KEY_ASYMMETRIC',
            'SERVICE_ROLE_KEY_ASYMMETRIC',
            'MEMEX_STORAGE_GATEWAY_SECRET',
        ],
    ],
    [
        'migrate',
        [
            'ANON_KEY',
            'SERVICE_ROLE_KEY',
            'MEMEX_PUBLISHABLE_KEY',
            'MEMEX_AUTH_DATABASE_PASSWORD',
            'MEMEX_REST_DATABASE_PASSWORD',
            'SECRET_KEY_BASE',
            'REALTIME_DB_ENC_KEY',
        ],
    ],
    [
        'memex-core',
        [
            'BETTER_AUTH_SECRET',
            'MEMEX_AUTH_DATABASE_PASSWORD',
            'MEMEX_AUTH_GATEWAY_SECRET',
            'MEMEX_STORAGE_GATEWAY_SECRET',
            'BACKGROUND_WORKER_SERVICE_TOKEN',
            'MEDIA_TRANSCRIPTION_SERVICE_TOKEN',
            'OPENROUTER_KEY_ENCRYPTION_KEY',
            'AGENT_RUNTIME_INTERNAL_TOKEN',
            'PROVIDER_RUNTIME_INTERNAL_TOKEN',
            'PROVIDER_RUNTIME_ENCRYPTION_KEY',
            'AI_ACTION_SIGNING_KEY',
            'PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET',
            'PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET',
            'PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET',
            'MEMEX_BACKUP_PASSPHRASE',
            'MEMEX_INSTANCE_ID',
        ],
    ],
    [
        'memex-auth',
        [
            'BETTER_AUTH_SECRET',
            'MEMEX_AUTH_DATABASE_PASSWORD',
            'MEMEX_AUTH_GATEWAY_SECRET',
            'PROVIDER_RUNTIME_CHATGPT_LOGIN_CLIENT_SECRET',
            'PROVIDER_RUNTIME_CLAUDE_LOGIN_CLIENT_SECRET',
            'PROVIDER_RUNTIME_GROK_LOGIN_CLIENT_SECRET',
        ],
    ],
    ['realtime', ['SECRET_KEY_BASE']],
    ['qdrant', ['QDRANT_API_KEY', 'QDRANT_READ_API_KEY']],
    [
        'object-storage',
        [
            'MEMEX_OBJECT_STORAGE_ACCESS_KEY_ID',
            'MEMEX_OBJECT_STORAGE_SECRET_ACCESS_KEY',
        ],
    ],
]

function isReadableLiteral(value) {
    if (typeof value !== 'string') return false
    const trimmed = value.trim()
    return trimmed.length > 0 && !trimmed.includes('${{')
}

export function isVariableSet(existingVariables, key) {
    if (!Object.prototype.hasOwnProperty.call(existingVariables, key)) {
        return false
    }
    const value = existingVariables[key]
    // Railway returns null for sealed variables; treat them as already set so
    // setup never overwrites or rotates sealed credentials.
    if (value === null) return true
    return typeof value === 'string' && value.trim() !== ''
}

export function diffMissingVariables(existingVariables, desiredVariables) {
    const missing = {}
    for (const [key, value] of Object.entries(desiredVariables)) {
        if (!isVariableSet(existingVariables, key)) {
            missing[key] = value
        }
    }
    return missing
}

function harvestSeedEnvironment(setupEnv, existingByService) {
    const seed = { ...setupEnv }
    for (const [serviceName, keys] of EXISTING_SECRET_OWNERS) {
        const serviceVars = existingByService.get(serviceName)
        if (!serviceVars) continue
        for (const key of keys) {
            if (
                !isReadableLiteral(seed[key]) &&
                isReadableLiteral(serviceVars[key])
            ) {
                seed[key] = serviceVars[key].trim()
            }
        }
    }
    const realtimeVars = existingByService.get('realtime')
    if (
        !isReadableLiteral(seed.REALTIME_DB_ENC_KEY) &&
        isReadableLiteral(realtimeVars?.DB_ENC_KEY)
    ) {
        seed.REALTIME_DB_ENC_KEY = realtimeVars.DB_ENC_KEY.trim()
    }
    const restVars = existingByService.get('rest')
    if (
        !isReadableLiteral(seed.MEMEX_REST_DATABASE_PASSWORD) &&
        isReadableLiteral(restVars?.PGRST_DB_URI)
    ) {
        try {
            const parsed = new URL(restVars.PGRST_DB_URI.trim())
            if (parsed.username === 'authenticator' && parsed.password) {
                seed.MEMEX_REST_DATABASE_PASSWORD = decodeURIComponent(
                    parsed.password,
                )
            }
        } catch {
            // Ignore malformed existing URI and fall back to deterministic derivation.
        }
    }
    return seed
}

export function createRailwaySetupClient({ token, apiUrl }) {
    const endpoint = apiUrl?.trim() || DEFAULT_RAILWAY_API_URL
    return {
        async request(query, variables = {}) {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'project-access-token': token,
                },
                body: JSON.stringify({ query, variables }),
                signal: AbortSignal.timeout(30_000),
            })
            if (!response.ok) {
                throw new Error(
                    `Railway API returned ${response.status} ${response.statusText}`,
                )
            }
            const result = await response.json()
            if (result.errors?.length) {
                throw new Error(
                    `Railway API rejected the operation: ${result.errors
                        .map((error) => error.message)
                        .join('; ')}`,
                )
            }
            return result.data
        },
    }
}

async function loadProjectContext(client, env) {
    const tokenData = await client.request(`
        query MemexRailwaySetupProjectToken {
            projectToken {
                projectId
                environmentId
            }
        }
    `)
    const projectId = tokenData?.projectToken?.projectId
    const environmentId = tokenData?.projectToken?.environmentId
    if (!projectId || !environmentId) {
        throw new Error(
            'MEMEX_RAILWAY_PROJECT_TOKEN must be a project token scoped to this Railway environment.',
        )
    }
    if (env.RAILWAY_PROJECT_ID && env.RAILWAY_PROJECT_ID !== projectId) {
        throw new Error(
            'MEMEX_RAILWAY_PROJECT_TOKEN belongs to a different Railway project.',
        )
    }
    if (
        env.RAILWAY_ENVIRONMENT_ID &&
        env.RAILWAY_ENVIRONMENT_ID !== environmentId
    ) {
        throw new Error(
            'MEMEX_RAILWAY_PROJECT_TOKEN belongs to a different Railway environment.',
        )
    }

    const projectData = await client.request(
        `
            query MemexRailwaySetupServices($projectId: String!) {
                project(id: $projectId) {
                    services {
                        edges {
                            node {
                                id
                                name
                            }
                        }
                    }
                }
            }
        `,
        { projectId },
    )
    const services = projectData?.project?.services?.edges?.map(
        (edge) => edge.node,
    )
    if (!Array.isArray(services)) {
        throw new Error('Railway project services could not be loaded.')
    }
    return { projectId, environmentId, services }
}

async function loadServiceVariables(client, context, serviceId) {
    const data = await client.request(
        `
            query MemexRailwaySetupVariables(
                $projectId: String!
                $environmentId: String!
                $serviceId: String
            ) {
                variables(
                    projectId: $projectId
                    environmentId: $environmentId
                    serviceId: $serviceId
                    unrendered: true
                )
            }
        `,
        {
            projectId: context.projectId,
            environmentId: context.environmentId,
            serviceId,
        },
    )
    return data?.variables ?? {}
}

async function upsertServiceVariables(client, context, serviceId, variables) {
    await client.request(
        `
            mutation MemexRailwaySetupVariableCollectionUpsert(
                $input: VariableCollectionUpsertInput!
            ) {
                variableCollectionUpsert(input: $input)
            }
        `,
        {
            input: {
                projectId: context.projectId,
                environmentId: context.environmentId,
                serviceId,
                variables,
                replace: false,
                skipDeploys: true,
            },
        },
    )
}

async function triggerServiceDeploy(client, environmentId, serviceId) {
    const data = await client.request(
        `
            mutation MemexRailwaySetupServiceDeploy(
                $serviceId: String!
                $environmentId: String!
            ) {
                serviceInstanceDeployV2(
                    serviceId: $serviceId
                    environmentId: $environmentId
                )
            }
        `,
        { serviceId, environmentId },
    )
    return data?.serviceInstanceDeployV2 ?? null
}

export async function runRailwaySetup({
    env = process.env,
    client = null,
    skipDeploys = false,
    log = (line) => process.stdout.write(`[setup] ${line}\n`),
} = {}) {
    const jwtSecret = env.JWT_SECRET?.trim() || ''
    if (!jwtSecret || Buffer.byteLength(jwtSecret) < 32) {
        throw new Error(
            'Railway setup requires JWT_SECRET (at least 32 bytes).',
        )
    }
    const token = env.MEMEX_RAILWAY_PROJECT_TOKEN?.trim() || ''
    if (!token) {
        throw new Error(
            'MEMEX_RAILWAY_PROJECT_TOKEN is not set. Create a Project Token in Railway Project Settings -> Tokens for this environment, set MEMEX_RAILWAY_PROJECT_TOKEN on the setup service, and redeploy.',
        )
    }

    const railwayClient =
        client ??
        createRailwaySetupClient({
            token,
            apiUrl: env.MEMEX_RAILWAY_API_URL,
        })

    const context = await loadProjectContext(railwayClient, env)
    const servicesByName = new Map(
        context.services.map((service) => [service.name, service]),
    )

    const hasCombinedCore = servicesByName.has('memex-core')
    const hasSplitCore =
        servicesByName.has('memex-auth') ||
        servicesByName.has('memex-storage-gateway') ||
        servicesByName.has('functions-always-on')
    if (!hasCombinedCore && !hasSplitCore) {
        throw new Error(
            'Railway project is missing memex-core (and has no split core services to provision).',
        )
    }
    const combined = hasCombinedCore

    const targetServices = SETUP_SERVICE_ORDER.map((name) =>
        servicesByName.get(name),
    ).filter(Boolean)

    const existingByService = new Map()
    for (const service of targetServices) {
        const existing = await loadServiceVariables(
            railwayClient,
            context,
            service.id,
        )
        existingByService.set(service.name, existing)
    }

    const postgresHost = env.POSTGRES_HOST?.trim() || 'db.railway.internal'
    const postgresPort = env.POSTGRES_PORT?.trim() || '5432'
    const postgresDb = env.POSTGRES_DB?.trim() || 'postgres'
    const databaseUrl = `postgresql://${postgresHost}:${postgresPort}/${encodeURIComponent(postgresDb)}`

    const seedEnvironment = harvestSeedEnvironment(env, existingByService)
    const { services: desiredByService } = provisionServiceCredentials({
        currentEnvironment: seedEnvironment,
        databaseUrl,
        combined,
        includeMigrationService: servicesByName.has('migrate'),
        railwayProjectToken: token,
        generateRoot: false,
    })

    const updatedServices = []
    const skippedServices = []
    let totalVariablesWritten = 0

    for (const service of targetServices) {
        const desired = desiredByService[service.name]
        if (!desired) continue
        const existing = existingByService.get(service.name) ?? {}
        const missing = diffMissingVariables(existing, desired)
        const missingKeys = Object.keys(missing)
        if (missingKeys.length === 0) {
            log(`${service.name}: already provisioned (0 variables changed)`)
            skippedServices.push(service.name)
            continue
        }
        log(
            `${service.name}: writing ${missingKeys.length} variable(s) (${missingKeys.join(', ')})`,
        )
        await upsertServiceVariables(
            railwayClient,
            context,
            service.id,
            missing,
        )
        updatedServices.push({ service, keys: missingKeys })
        totalVariablesWritten += missingKeys.length
    }

    const triggeredDeployments = []
    if (!skipDeploys) {
        for (const { service } of updatedServices) {
            const deploymentId = await triggerServiceDeploy(
                railwayClient,
                context.environmentId,
                service.id,
            )
            log(
                `${service.name}: triggered redeploy${deploymentId ? ` (${deploymentId})` : ''}`,
            )
            triggeredDeployments.push({
                service: service.name,
                deploymentId,
            })
        }
    }

    if (updatedServices.length === 0) {
        log(
            'All services already have credentials; no changes or redeploys needed.',
        )
    } else {
        log(
            `Provisioned ${totalVariablesWritten} variable(s) across ${updatedServices.length} service(s).`,
        )
    }

    return {
        projectId: context.projectId,
        environmentId: context.environmentId,
        updatedServices: updatedServices.map(({ service, keys }) => ({
            service: service.name,
            keys,
        })),
        skippedServices,
        triggeredDeployments,
        totalVariablesWritten,
    }
}
