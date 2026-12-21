import type { CommandConfig, TargetApp } from 'e2e'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { webApp as pgliteWebApp } from './pglite/project.ts'

/**
 * Which backend the web target runs against.
 *
 * - `E2E_NAMESPACE=<ns>`: an isolated native-launcher stack started with
 *   `pnpm run e2e:ns up <ns> --port-offset <N>` (see testing/e2e/README.md).
 *   The runner does not start or stop it.
 * - `E2E_BASE_URL=<url>` with `E2E_API_URL` and `E2E_ENV_FILE`: any other
 *   running stack that is not the developer's own.
 * - Neither: the in-process PGlite app, started by the runner.
 */
export interface E2EBackend {
    namespace: string | null
    baseUrl: string
    apiUrl: string
    envFile: string
}

const repoRoot = resolve(process.env.E2E_APP_ROOT ?? process.cwd())

function readNamespaceBackend(namespace: string): E2EBackend {
    const file = resolve(repoRoot, '.cache/e2e', namespace, 'namespace.json')
    let parsed: { baseUrl: string; apiUrl: string; envFile: string }
    try {
        parsed = JSON.parse(readFileSync(file, 'utf8'))
    } catch (error) {
        throw new Error(
            `E2E_NAMESPACE=${namespace}: ${file} is missing. Start it with pnpm run e2e:ns up ${namespace} --port-offset <N>.`,
            { cause: error },
        )
    }
    return {
        namespace,
        baseUrl: parsed.baseUrl,
        apiUrl: parsed.apiUrl,
        envFile: parsed.envFile,
    }
}

function resolveBackend(): E2EBackend | null {
    const namespace = process.env.E2E_NAMESPACE?.trim()
    if (namespace) return readNamespaceBackend(namespace)
    const baseUrl = process.env.E2E_BASE_URL?.trim()
    if (!baseUrl) return null
    const apiUrl = process.env.E2E_API_URL?.trim()
    const envFile = process.env.E2E_ENV_FILE?.trim()
    if (!apiUrl || !envFile) {
        throw new Error('E2E_BASE_URL needs E2E_API_URL and E2E_ENV_FILE.')
    }
    return { namespace: null, baseUrl, apiUrl, envFile: resolve(envFile) }
}

export const backend = resolveBackend()

export const webApp: TargetApp = backend
    ? // The identity keeps cache and session entries stable across offsets.
      { url: backend.baseUrl, identity: 'memex-web' }
    : pgliteWebApp

export const buildCommands: readonly CommandConfig[] = [
    { executable: 'pnpm', args: ['run', 'build:self-hosted:web'] },
]

export const verifyDeployedRevision:
    | ((revision: string) => Promise<void>)
    | undefined = undefined
