import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Where one extension test namespace lives: a backend namespace of
 * `pnpm run e2e:ns` (testing/e2e/scripts/backend-namespace.mjs) plus the
 * extension build and the browser profile of this harness. Everything a run
 * writes sits under `.cache/e2e/<namespace>/`, never in the development
 * outputs.
 *
 * `E2E_EXTENSION_NAMESPACE` and `E2E_EXTENSION_PORT_OFFSET` select it
 * (default: `extension` on offset 1900). `E2E_EXTENSION_DIR` loads another
 * build than the namespace's own, and `E2E_EXTENSION_PROFILE_SUFFIX` gives a
 * run its own profile, so two builds can run against one namespace at once
 * (`pnpm run ui:evidence`).
 */
export interface ExtensionNamespace {
    name: string
    portOffset: number
    repoRoot: string
    home: string
    extensionDir: string
    profileDir: string
    /**
     * Names this run's profile, its Chrome pid/log files and its default
     * output folder: `fresh`, `shared`, or `shared-<i>of<N>` for shard i of
     * N of the signed-in suite (`E2E_EXTENSION_SHARD=i/N`, set by run.ts),
     * then `-<E2E_EXTENSION_PROFILE_SUFFIX>` when set. Each shard has its own
     * profile and so its own signed-in account.
     */
    profileName: string
    /** The signed-in shard this process runs, when the suite is split. */
    shard?: { index: number; total: number }
    /**
     * `fresh`: every attempt starts from a newly installed extension (the
     * profile is wiped before each browser launch). `shared`: every attempt
     * reuses one profile, so a sign-in carries over like for a person.
     */
    profileMode: 'fresh' | 'shared'
    /** The self-hosted server: web app, `/api/*` and discovery on one origin. */
    serverOrigin: string
    /** The backend gateway behind the server (REST, auth, storage). */
    gatewayOrigin: string
}

/** The fixed ID the manifest `key` gives every build of the extension. */
export const MEMEX_EXTENSION_ID = 'jafcdndekgfbdajgmkiogbjackacckdp'

const DEFAULT_NAMESPACE = 'extension'
const DEFAULT_PORT_OFFSET = 1900
// Launcher default ports (server/launcher/config.mjs DEFAULT_PORTS).
const SERVER_PORT = 3210
const GATEWAY_PORT = 54321

export function resolveExtensionNamespace(
    env: NodeJS.ProcessEnv = process.env,
): ExtensionNamespace {
    const name = env.E2E_EXTENSION_NAMESPACE?.trim() || DEFAULT_NAMESPACE
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
        throw new Error(
            `E2E_EXTENSION_NAMESPACE must be lowercase letters, digits and dashes, got "${name}"`,
        )
    }
    const portOffset = Number(
        env.E2E_EXTENSION_PORT_OFFSET?.trim() || DEFAULT_PORT_OFFSET,
    )
    if (!Number.isInteger(portOffset) || portOffset < 200 || portOffset % 100) {
        throw new Error(
            'E2E_EXTENSION_PORT_OFFSET must be a multiple of 100, at least 200: lower offsets are the development stack',
        )
    }
    // The runner and its workers may run from testing/e2e; anchor on this file.
    const repoRoot = resolve(
        dirname(fileURLToPath(import.meta.url)),
        '../../..',
    )
    const profileMode = env.E2E_EXTENSION_PROFILE?.trim() || 'shared'
    if (profileMode !== 'fresh' && profileMode !== 'shared') {
        throw new Error(
            `E2E_EXTENSION_PROFILE must be "fresh" or "shared", got "${profileMode}"`,
        )
    }
    const shardText = env.E2E_EXTENSION_SHARD?.trim()
    let shard: ExtensionNamespace['shard']
    if (shardText) {
        const match = /^(\d+)\/(\d+)$/.exec(shardText)
        const index = Number(match?.[1])
        const total = Number(match?.[2])
        if (!match || index < 1 || index > total) {
            throw new Error(
                `E2E_EXTENSION_SHARD must be "<index>/<total>", such as 2/4, got "${shardText}"`,
            )
        }
        if (profileMode !== 'shared') {
            throw new Error(
                'E2E_EXTENSION_SHARD splits the signed-in suite only (E2E_EXTENSION_PROFILE=shared)',
            )
        }
        shard = { index, total }
    }
    const profileSuffix = env.E2E_EXTENSION_PROFILE_SUFFIX?.trim()
    if (profileSuffix && !/^[a-z0-9][a-z0-9-]*$/.test(profileSuffix)) {
        throw new Error(
            `E2E_EXTENSION_PROFILE_SUFFIX must be lowercase letters, digits and dashes, got "${profileSuffix}"`,
        )
    }
    const profileName = [
        shard ? `${profileMode}-${shard.index}of${shard.total}` : profileMode,
        profileSuffix,
    ]
        .filter(Boolean)
        .join('-')
    const home = resolve(repoRoot, '.cache/e2e', name)
    return {
        name,
        portOffset,
        repoRoot,
        home,
        extensionDir: env.E2E_EXTENSION_DIR?.trim()
            ? resolve(env.E2E_EXTENSION_DIR.trim())
            : resolve(home, 'extension'),
        profileDir: resolve(home, `chrome-profile-${profileName}`),
        profileName,
        shard,
        profileMode,
        serverOrigin: `http://localhost:${SERVER_PORT + portOffset}`,
        gatewayOrigin: `http://127.0.0.1:${GATEWAY_PORT + portOffset}`,
    }
}
