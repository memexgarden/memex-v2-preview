declare const Deno:
    | {
          env?: {
              get?: (name: string) => string | undefined
          }
      }
    | undefined

export function getPositiveIntegerEnvValue(name: string): number | undefined {
    const processEnv =
        typeof process !== 'undefined' &&
        typeof process.env === 'object' &&
        process.env
            ? process.env
            : undefined
    const denoEnv =
        typeof Deno !== 'undefined' && typeof Deno.env?.get === 'function'
            ? Deno.env
            : undefined
    const rawValue = processEnv?.[name] ?? denoEnv?.get?.(name)
    if (!rawValue?.trim()) {
        return undefined
    }

    const parsedValue = Number(rawValue)
    return Number.isFinite(parsedValue) && parsedValue > 0
        ? Math.trunc(parsedValue)
        : undefined
}

export function isVerboseBatchLoggingEnabled(): boolean {
    const value = getRuntimeEnvValue('NAMED_ENTITY_VERBOSE_BATCH_LOGS')
    return value === true || value === 'true' || value === '1'
}

export function isVitestRuntime(): boolean {
    const isVitest =
        getRuntimeEnvValue('VITEST') ??
        getRuntimeEnvValue('VITEST_WORKER_ID') ??
        getRuntimeEnvValue('VITEST_POOL_ID')
    if (isVitest === true || (typeof isVitest === 'string' && isVitest)) {
        return true
    }

    try {
        return (
            process.env.VITEST === 'true' ||
            Boolean(process.env.VITEST_WORKER_ID) ||
            Boolean(process.env.VITEST_POOL_ID)
        )
    } catch {
        return false
    }
}

function getRuntimeEnvValue(key: string): unknown {
    try {
        const importMetaEnv = Function('return import.meta.env')() as
            | Record<string, unknown>
            | undefined
        const value = importMetaEnv?.[key]
        if (value != null) {
            return value
        }
    } catch {
        // import.meta.env is only available in some runtimes.
    }

    try {
        return process.env[key]
    } catch {
        return undefined
    }
}
