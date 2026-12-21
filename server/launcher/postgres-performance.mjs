export const DEFAULT_REST_DB_POOL = 10
export const DEFAULT_REALTIME_DB_POOL = 5
export const DEFAULT_REALTIME_REPLICA_POOL = 5

const POSTGRES_SUPERUSER_RESERVED_CONNECTIONS = 3
const WORKERS_LISTEN_CONNECTIONS = 4

const POSTGRES_PERFORMANCE_FLAGS = [
    ['postgres.sharedBuffersMb', 'shared_buffers', (v) => `${v}MB`],
    ['postgres.workMemMb', 'work_mem', (v) => `${v}MB`],
    [
        'postgres.maintenanceWorkMemMb',
        'maintenance_work_mem',
        (v) => `${v}MB`,
    ],
    ['postgres.maxConnections', 'max_connections', String],
    ['postgres.autovacuumMaxWorkers', 'autovacuum_max_workers', String],
    [
        'postgres.maxParallelWorkersPerGather',
        'max_parallel_workers_per_gather',
        String,
    ],
    ['postgres.jit', 'jit', (v) => (v ? 'on' : 'off')],
]

function parseOptionalPositiveInt(env, key) {
    const raw = typeof env?.[key] === 'string' ? env[key].trim() : ''
    if (!raw) return null
    const parsed = Number(raw)
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

export function assertPostgresMaxConnections({
    maxConnections,
    restPool,
    realtimeDbPool,
    realtimeReplicaPool,
}) {
    const minimumRequired =
        restPool +
        realtimeDbPool +
        realtimeReplicaPool +
        WORKERS_LISTEN_CONNECTIONS +
        POSTGRES_SUPERUSER_RESERVED_CONNECTIONS
    if (maxConnections < minimumRequired) {
        throw new Error(
            `MEMEX_PERF_PG_MAX_CONNECTIONS (${maxConnections}) is lower than the minimum connections required by the stack (${minimumRequired}: rest=${restPool}, realtime=${realtimeDbPool}+${realtimeReplicaPool}, workers=${WORKERS_LISTEN_CONNECTIONS}, postgres reserved=${POSTGRES_SUPERUSER_RESERVED_CONNECTIONS}). Increase postgres.maxConnections or reduce connection pool sizes.`,
        )
    }
}

function setPostgresConfigArg(args, key, value) {
    const next = [...args]
    const prefix = `${key}=`
    for (let i = 0; i < next.length - 1; i += 1) {
        if (next[i] === '-c' && String(next[i + 1]).startsWith(prefix)) {
            next[i + 1] = `${key}=${value}`
            return next
        }
    }
    next.push('-c', `${key}=${value}`)
    return next
}

export function applyPostgresPerformanceArgs(
    baseArgs,
    { env, values, isRailway = false },
) {
    let args = [...(baseArgs ?? [])]

    if (values['postgres.maxConnections'] !== undefined) {
        const restPool =
            values['rest.dbPool'] ??
            parseOptionalPositiveInt(env, 'PGRST_DB_POOL') ??
            (isRailway ? 1 : DEFAULT_REST_DB_POOL)
        const realtimeDbPool =
            values['realtime.dbPoolSize'] ??
            parseOptionalPositiveInt(env, 'DB_POOL_SIZE') ??
            (isRailway ? 1 : DEFAULT_REALTIME_DB_POOL)
        const realtimeReplicaPool =
            values['realtime.dbPoolSize'] ??
            parseOptionalPositiveInt(env, 'DB_REPLICA_POOL_SIZE') ??
            (isRailway ? 1 : DEFAULT_REALTIME_REPLICA_POOL)
        assertPostgresMaxConnections({
            maxConnections: values['postgres.maxConnections'],
            restPool,
            realtimeDbPool,
            realtimeReplicaPool,
        })
    }

    for (const [id, key, format] of POSTGRES_PERFORMANCE_FLAGS) {
        if (values[id] !== undefined) {
            args = setPostgresConfigArg(args, key, format(values[id]))
        }
    }

    return args
}
