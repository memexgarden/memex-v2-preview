export interface RuntimeEnvSnapshot {
    useEmulator?: unknown
    mode?: unknown
    publicOrigin?: unknown
    apiUrl?: unknown
    functionsUrl?: unknown
    isVitest?: unknown
    vitestPoolId?: unknown
    vitestWorkerId?: unknown
    nodeEnv?: unknown
}

/**
 * Derives emulator mode from an explicit environment snapshot.
 * Runtime composition owns reading platform environment variables.
 */
export const isEmulator = (environment: RuntimeEnvSnapshot): boolean =>
    environment.useEmulator === 'true' ||
    environment.useEmulator === true ||
    environment.isVitest === 'true' ||
    environment.isVitest === true ||
    (typeof environment.vitestPoolId === 'string' &&
        environment.vitestPoolId.length > 0) ||
    (typeof environment.vitestWorkerId === 'string' &&
        environment.vitestWorkerId.length > 0) ||
    environment.nodeEnv === 'test' ||
    environment.mode === 'development' ||
    environment.mode === 'test' ||
    (typeof environment.apiUrl === 'string' &&
        (environment.apiUrl.includes(':54321') ||
            environment.apiUrl.includes(':54323')))

export const isProduction = (environment: RuntimeEnvSnapshot): boolean =>
    !isEmulator(environment)
