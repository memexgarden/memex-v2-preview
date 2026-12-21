import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import process from 'node:process'

const DEFAULT_MANAGED_SERVICES = [
    'setup',
    'db',
    'migrate',
    'realtime',
    'rest',
    'qdrant',
    'object-storage',
    'memex-gateway',
    'memex-core',
    'memex-workers',
    'memex-provider-runtime',
    'memex-caddy',
    // Legacy services retained so pre-upgrade Railway projects pass preflight.
    'memex-storage-gateway',
    'memex-auth',
    'functions-always-on',
    'functions-serverless',
    'memex-server',
]

const planPath = process.argv[2]
let managedNames = new Set(DEFAULT_MANAGED_SERVICES)
if (planPath && existsSync(planPath)) {
    const plan = JSON.parse(await readFile(planPath, 'utf8'))
    managedNames = new Set([
        ...DEFAULT_MANAGED_SERVICES,
        ...Object.keys(plan.services ?? {}),
    ])
}

let source = ''
for await (const chunk of process.stdin) source += chunk
const listed = JSON.parse(source)
const services = Array.isArray(listed) ? listed : listed?.services
if (
    !Array.isArray(services) ||
    services.some(
        (entry) => typeof entry?.name !== 'string' || !entry.name.trim(),
    )
) {
    throw new Error('Railway service list has an invalid format')
}
const unmanagedNames = services
    .map((entry) => entry.name.trim())
    .filter((name) => !managedNames.has(name))

if (
    unmanagedNames.length > 0 &&
    process.env.MEMEX_RAILWAY_ALLOW_UNMANAGED_SERVICES !== 'true'
) {
    throw new Error(
        [
            'Memex Railway deployment requires a dedicated project.',
            `The linked environment contains unmanaged services: ${unmanagedNames.join(', ')}.`,
            'Create/link an empty project, or set MEMEX_RAILWAY_ALLOW_UNMANAGED_SERVICES=true only after reviewing the destructive IaC plan.',
        ].join(' '),
    )
}
