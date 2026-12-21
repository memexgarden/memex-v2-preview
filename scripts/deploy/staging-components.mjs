import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { stagingRevision } from './staging-revision.mjs'

export const STAGING_PROTOCOL_VERSION = 1
export const STAGING_ARTIFACT_SCHEMA_VERSION = 1
export const COMPONENT_NAMES = [
    'web',
    'runtime',
    'functions',
    'auth',
    'storageGateway',
    'restGateway',
    'migrations',
]

const defaultRepoRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../..',
)

const TEST_EXCLUDES = [
    ':(exclude,glob)**/*.test.*',
    ':(exclude,glob)**/*.spec.*',
    ':(exclude,glob)**/*.e2e.ts',
    ':(exclude,glob)**/vitest.config.*',
    ':(exclude,glob)**/*.log',
    ':(exclude,glob)**/__tests__/**',
]

export const COMPONENT_SPECS = {
    web: {
        paths: [
            'client',
            ':(exclude)client/touchpoints/mobile',
            ':(exclude)client/touchpoints/extension',
            ':(exclude)client/touchpoints/obsidian',
            ':(exclude)client/touchpoints/sdk',
            'common',
            'config',
            'patches',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'tsconfig.json',
            'tsconfig.base.json',
            'scripts/build-tools/finalize-self-hosted-web.mjs',
            'scripts/build-tools/app-shell-manifest.mjs',
            'scripts/build-tools/mobile-saved-page-shell.mjs',
            'scripts/build-tools/release-version.mjs',
            'scripts/build-tools/run-pnpm-scripts-parallel.mjs',
            'scripts/deploy/build-staging-artifacts.mjs',
        ],
        packageFields: ['package.json', 'client/package.json'],
        envNames: [
            'MEMEX_SELF_HOSTED_DEBUG_BUILD',
            'MEMEX_DISABLE_SENTRY',
            'MEMEX_INCLUDE_TEST_IDS',
        ],
        envPrefixes: ['VITE_'],
    },
    runtime: {
        paths: [
            'server/src',
            'server/scripts/database/migrate.mjs',
            // esbuild bundles these launcher modules from server code; the
            // infra hash covers them, but not this component's build cache.
            'server/launcher/network-defaults.mjs',
            'server/launcher/feature-environment.mjs',
            'server/launcher/storage-environment.mjs',
            'server/launcher/performance-profiles.json',
            'server/services/railway/provider-runtime/src',
            'server/services/railway/provider-runtime/package.json',
            'server/package.json',
            'server/tsconfig.json',
            'common',
            'config',
            'patches',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'scripts/build-tools/build-self-hosted-runtime.mjs',
            'scripts/build-tools/generate-self-hosted-function-options.mjs',
            'scripts/deploy/build-staging-artifacts.mjs',
        ],
        packageFields: ['package.json'],
        envNames: ['MEMEX_SELF_HOSTED_DEBUG_BUILD'],
        envPrefixes: [],
    },
    functionsShared: {
        paths: [
            'server/functions/functions.json',
            'server/functions/_shared',
            ':(exclude)server/functions/_shared/vendored',
            'server/services/railway/functions',
            'server/src',
            // esbuild bundles these launcher modules from server code; the
            // infra hash covers them, but not this component's build cache.
            'server/launcher/network-defaults.mjs',
            'server/launcher/feature-environment.mjs',
            'server/launcher/storage-environment.mjs',
            'server/launcher/performance-profiles.json',
            'common',
            'config',
            'patches',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'client/touchpoints/self-hosting/runtime-dependencies/package.json',
            'scripts/build-tools/prepare-functions.mjs',
            'scripts/build-tools/fix-vendored-imports.mjs',
            'scripts/build-tools/generate-self-hosted-function-options.mjs',
            'scripts/deploy/compile-railway-function-snapshot.mjs',
            'scripts/edge-functions',
            'scripts/deploy/build-staging-artifacts.mjs',
            'scripts/deploy/build-staging-functions.mjs',
        ],
        packageFields: ['package.json'],
        envNames: ['MEMEX_SELF_HOSTED_DEBUG_BUILD'],
        envPrefixes: [],
    },
    auth: {
        paths: [
            'server/services/railway/auth',
            ':(exclude)server/services/railway/auth/node_modules',
        ],
        packageFields: [],
        envNames: [],
        envPrefixes: [],
    },
    storageGateway: {
        paths: [
            'server/services/railway/storage-gateway',
            ':(exclude)server/services/railway/storage-gateway/node_modules',
        ],
        packageFields: [],
        envNames: [],
        envPrefixes: [],
    },
    restGateway: {
        paths: ['server/services/railway/rest-gateway'],
        packageFields: [],
        envNames: [],
        envPrefixes: [],
    },
    migrations: {
        paths: ['server/database/migrations'],
        packageFields: [],
        envNames: [],
        envPrefixes: [],
    },
    infra: {
        paths: [
            '.nvmrc',
            'pnpm-lock.yaml',
            'pnpm-workspace.yaml',
            'patches',
            'tsconfig.json',
            'tsconfig.base.json',
            'server/package.json',
            'server/tsconfig.json',
            'client/package.json',
            'client/touchpoints/mobile/package.json',
            'client/touchpoints/sdk/package.json',
            'client/touchpoints/self-hosting/runtime-dependencies/package.json',
            'server/services/railway/provider-runtime/package.json',
            'server/services/railway/auth/package.json',
            'server/services/railway/auth/pnpm-lock.yaml',
            'server/services/railway/storage-gateway/package.json',
            'server/services/railway/storage-gateway/pnpm-lock.yaml',
            'server/services/railway/staging',
            ':(exclude)server/services/railway/staging/export.sh',
            'server/services/railway/realtime',
            'server/services/railway/qdrant',
            'server/launcher',
            ':(exclude)server/launcher/bench-machine*',
            ':(exclude)server/launcher/migrate-from-compose*',
            'scripts/dev/local-functions-env.mjs',
            'scripts/dev/local-web-origin.mjs',
            'testing/search-evals/corpora.ts',
        ],
        packageFields: ['package.json'],
        envNames: [],
        envPrefixes: [],
    },
    checksRunner: {
        paths: [
            '.nvmrc',
            'scripts/checks/staging.mjs',
            'scripts/deploy/staging-revision.mjs',
            'scripts/deploy/stage-performance-checks.mjs',
            'server/services/railway/search-speed/railway.json',
            'server/services/railway/search-speed/railpack.json',
            'common/src/features/self-hosting/types.ts',
            'testing/search-evals/corpora.ts',
            'testing/search-evals/speed',
        ],
        packageFields: ['package.json'],
        envNames: [],
        envPrefixes: [],
    },
}

function git(repoRoot, args, indexFile) {
    return execFileSync('git', args, {
        cwd: repoRoot,
        env: indexFile
            ? { ...process.env, GIT_INDEX_FILE: indexFile }
            : process.env,
        encoding: 'utf8',
        maxBuffer: 128 * 1024 * 1024,
    })
}

async function readNormalizedPackageDeps(repoRoot, relPath, ref) {
    let raw
    if (ref) {
        try {
            raw = git(repoRoot, ['show', `${ref}:${relPath}`])
        } catch {
            return ''
        }
    } else {
        const full = path.join(repoRoot, relPath)
        if (!existsSync(full)) return ''
        raw = await readFile(full, 'utf8')
    }
    const pkg = JSON.parse(raw)
    return JSON.stringify({
        engines: pkg.engines ?? null,
        packageManager: pkg.packageManager ?? null,
        dependencies: pkg.dependencies ?? null,
        devDependencies:
            relPath === 'package.json'
                ? {
                      playwright: pkg.devDependencies?.playwright ?? null,
                      esbuild: pkg.devDependencies?.esbuild ?? null,
                      typescript: pkg.devDependencies?.typescript ?? null,
                  }
                : null,
        pnpm: pkg.pnpm ?? null,
    })
}

async function hashSpec(repoRoot, name, spec, { ref = null, indexFile } = {}) {
    const pathspecs = ['--', ...spec.paths, ...TEST_EXCLUDES]
    const hash = createHash('sha256')
    hash.update(
        `schema=${STAGING_ARTIFACT_SCHEMA_VERSION}\0proto=${STAGING_PROTOCOL_VERSION}\0spec=${name}\0`,
    )
    hash.update(
        git(repoRoot, ['ls-files', '-s', '-z', ...pathspecs], indexFile),
    )
    if (!ref) {
        const changed = git(repoRoot, [
            'ls-files',
            '-m',
            '-o',
            '--exclude-standard',
            '-z',
            ...pathspecs,
        ])
            .split('\0')
            .filter(Boolean)
        for (const file of [...new Set(changed)].sort()) {
            hash.update(`\0dirty ${file}\0`)
            const full = path.join(repoRoot, file)
            hash.update(existsSync(full) ? await readFile(full) : 'deleted')
        }
    }
    for (const pkgFile of spec.packageFields ?? []) {
        hash.update(`\0pkg ${pkgFile}\0`)
        hash.update(await readNormalizedPackageDeps(repoRoot, pkgFile, ref))
    }
    const envNames = Object.keys(process.env)
        .filter(
            (envName) =>
                (spec.envNames ?? []).includes(envName) ||
                (spec.envPrefixes ?? []).some((prefix) =>
                    envName.startsWith(prefix),
                ),
        )
        .sort()
    for (const envName of envNames) {
        hash.update(`\0env ${envName}=${process.env[envName]}`)
    }
    return hash.digest('hex')
}

export async function listEnabledFunctionSlugs(repoRoot = defaultRepoRoot) {
    const raw = await readFile(
        path.join(repoRoot, 'server/functions/functions.json'),
        'utf8',
    )
    const parsed = JSON.parse(raw)
    return Object.entries(parsed.functions ?? {})
        .filter(([, cfg]) => cfg.enabled !== false)
        .map(([slug]) => slug)
        .sort()
}

async function computeFunctionSlugHashes(
    repoRoot,
    { ref = null, indexFile } = {},
) {
    const raw = ref
        ? git(repoRoot, ['show', `${ref}:server/functions/functions.json`])
        : await readFile(
              path.join(repoRoot, 'server/functions/functions.json'),
              'utf8',
          )
    const parsed = JSON.parse(raw)
    const slugs = Object.entries(parsed.functions ?? {})
        .filter(([, cfg]) => cfg.enabled !== false)
        .map(([slug]) => slug)
        .sort()
    const slugHashes = {}
    for (const slug of slugs) {
        const spec = {
            paths: [`server/functions/${slug}`],
            packageFields: [],
            envNames: [],
            envPrefixes: [],
        }
        slugHashes[slug] = await hashSpec(repoRoot, `fn:${slug}`, spec, {
            ref,
            indexFile,
        })
    }
    return slugHashes
}

export async function readMigrationLedger(repoRoot = defaultRepoRoot) {
    const migrationsDir = path.join(repoRoot, 'server/database/migrations')
    const files = (await readdir(migrationsDir))
        .filter((name) => name.endsWith('.sql'))
        .sort()
    const entries = []
    for (const filename of files) {
        const content = await readFile(path.join(migrationsDir, filename))
        const sha256 = createHash('sha256').update(content).digest('hex')
        entries.push({ filename, sha256 })
    }
    const ledger = entries
        .map((entry) => `${entry.filename}|${entry.sha256}\n`)
        .join('')
    return { entries, ledger }
}

export async function computeStagingStateInputs({
    repoRoot = defaultRepoRoot,
    ref = null,
} = {}) {
    if (!ref) return collectInputs(repoRoot, null)
    // ls-tree cannot apply the same exclusions as ls-files.
    const dir = await mkdtemp(path.join(tmpdir(), 'staging-index-'))
    try {
        const indexFile = path.join(dir, 'index')
        const commit = git(repoRoot, ['rev-parse', '--verify', ref]).trim()
        git(repoRoot, ['read-tree', commit], indexFile)
        return await collectInputs(repoRoot, commit, indexFile)
    } finally {
        await rm(dir, { recursive: true, force: true })
    }
}

async function collectInputs(repoRoot, ref, indexFile) {
    const options = { ref, indexFile }
    const headSha = git(repoRoot, ['rev-parse', ref ?? 'HEAD']).trim()
    const revision = ref ? headSha : await stagingRevision()
    const [
        web,
        runtime,
        functionsSharedHash,
        functionSlugHashes,
        auth,
        storageGateway,
        restGateway,
        migrations,
        infraHash,
        checksRunnerHash,
    ] = await Promise.all([
        hashSpec(repoRoot, 'web', COMPONENT_SPECS.web, options),
        hashSpec(repoRoot, 'runtime', COMPONENT_SPECS.runtime, options),
        hashSpec(
            repoRoot,
            'functionsShared',
            COMPONENT_SPECS.functionsShared,
            options,
        ),
        computeFunctionSlugHashes(repoRoot, options),
        hashSpec(repoRoot, 'auth', COMPONENT_SPECS.auth, options),
        hashSpec(
            repoRoot,
            'storageGateway',
            COMPONENT_SPECS.storageGateway,
            options,
        ),
        hashSpec(repoRoot, 'restGateway', COMPONENT_SPECS.restGateway, options),
        hashSpec(repoRoot, 'migrations', COMPONENT_SPECS.migrations, options),
        hashSpec(repoRoot, 'infra', COMPONENT_SPECS.infra, options),
        hashSpec(
            repoRoot,
            'checksRunner',
            COMPONENT_SPECS.checksRunner,
            options,
        ),
    ])
    const functions = createHash('sha256')
        .update(functionsSharedHash + '\0')
        .update(JSON.stringify(functionSlugHashes))
        .digest('hex')

    const migrationInfo = ref ? null : await readMigrationLedger(repoRoot)

    return {
        protocolVersion: STAGING_PROTOCOL_VERSION,
        schemaVersion: STAGING_ARTIFACT_SCHEMA_VERSION,
        headSha,
        revision,
        infraHash,
        checksRunnerHash,
        functionsSharedHash,
        functionSlugHashes,
        componentHashes: {
            web,
            runtime,
            functions,
            auth,
            storageGateway,
            restGateway,
            migrations,
        },
        migrationLedger: migrationInfo?.ledger ?? null,
        migrationCount: migrationInfo?.entries.length ?? null,
    }
}

export function planStagingDeploy({ local, remote, flags = {} }) {
    const restoreCheckpoint = flags.restore ?? null
    const clean = Boolean(flags.clean)
    const forceFull = Boolean(flags.full)

    let mode = 'incremental'
    let modeReason = 'persistent staging infrastructure is compatible'
    if (forceFull) {
        mode = 'infra'
        modeReason = 'explicit --full deploy requested'
    } else if (!remote) {
        mode = 'infra'
        modeReason =
            'staging container does not report incremental staging-state.json yet (initial rollout)'
    } else if (remote.protocolVersion !== STAGING_PROTOCOL_VERSION) {
        mode = 'infra'
        modeReason = `staging protocol changed (${remote.protocolVersion ?? 'none'} -> ${STAGING_PROTOCOL_VERSION})`
    } else if (remote.infraHash !== local.infraHash) {
        mode = 'infra'
        modeReason = 'staging infrastructure or dependency lockfiles changed'
    }

    const remoteComponents = remote?.components ?? {}
    const changedComponents =
        mode === 'infra'
            ? [...COMPONENT_NAMES]
            : COMPONENT_NAMES.filter(
                  (name) =>
                      remoteComponents[name] !== local.componentHashes[name],
              )

    let functionDelta = { full: false, changedSlugs: [], removedSlugs: [] }
    if (changedComponents.includes('functions')) {
        if (
            mode === 'incremental' &&
            remote?.functionsSharedHash === local.functionsSharedHash &&
            remote?.functionSlugHashes &&
            typeof remote.functionSlugHashes === 'object'
        ) {
            const changedSlugs = Object.keys(local.functionSlugHashes)
                .filter(
                    (slug) =>
                        remote.functionSlugHashes[slug] !==
                        local.functionSlugHashes[slug],
                )
                .sort()
            const removedSlugs = Object.keys(remote.functionSlugHashes)
                .filter((slug) => !(slug in local.functionSlugHashes))
                .sort()
            functionDelta = {
                full: false,
                changedSlugs,
                removedSlugs,
            }
        } else {
            functionDelta = { full: true, changedSlugs: [], removedSlugs: [] }
        }
    }

    let dbAction = 'warm'
    let dbReason = 'keep existing warm database running'
    if (restoreCheckpoint) {
        dbAction = 'restore'
        dbReason = `restore immutable checkpoint ${restoreCheckpoint}`
    } else if (clean) {
        dbAction = 'clean'
        dbReason = 'restore pristine working copy from immutable checkpoint'
    } else if (remote?.migrationLedger && local.migrationLedger) {
        if (remote.migrationLedger === local.migrationLedger) {
            dbAction = 'warm'
            dbReason = 'migration history unchanged; keep warm database running'
        } else if (local.migrationLedger.startsWith(remote.migrationLedger)) {
            dbAction = 'migrate'
            dbReason =
                'forward-only migrations; publish immutable checkpoint and apply to warm database'
        } else {
            dbAction = 'divergent'
            dbReason =
                'migration history diverged; restore matching immutable checkpoint'
        }
    } else if (changedComponents.includes('migrations')) {
        dbAction = 'migrate'
        dbReason = 'migrations changed; reconcile against live database ledger'
    }

    const expectedServicesToRestart = []
    if (
        mode === 'infra' ||
        ['restore', 'clean', 'divergent'].includes(dbAction)
    ) {
        expectedServicesToRestart.push('all')
    } else {
        const needsCore = [
            'runtime',
            'functions',
            'auth',
            'storageGateway',
        ].some((name) => changedComponents.includes(name))
        if (needsCore) expectedServicesToRestart.push('core')
        if (changedComponents.includes('runtime')) {
            expectedServicesToRestart.push('workers?', 'provider-runtime?')
        }
        if (changedComponents.includes('restGateway')) {
            expectedServicesToRestart.push('gateway')
        }
    }

    const noOp =
        mode === 'incremental' &&
        changedComponents.length === 0 &&
        dbAction === 'warm' &&
        remote?.revision === local.revision

    return {
        mode,
        modeReason,
        changedComponents,
        functionDelta,
        dbAction,
        dbReason,
        restoreCheckpoint,
        expectedServicesToRestart,
        noOp,
    }
}
