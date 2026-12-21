export const LAUNCHER_CACHE_DIR = '/app/.memex-programs'

export const railpackServiceSpecs = {
    setup: {
        railpackConfigPath: 'server/services/railway/setup/railpack.json',
        startCommand: 'node server/launcher/cli.mjs setup --mode railway',
    },
    db: {
        railpackConfigPath: 'server/services/railway/postgres/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install postgres --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh postgres --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    rest: {
        railpackConfigPath: 'server/services/railway/rest/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install postgrest --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh rest --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-gateway': {
        railpackConfigPath:
            'server/services/railway/rest-gateway/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install caddy --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh gateway --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    realtime: {
        railpackConfigPath: 'server/services/railway/realtime/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install realtime caddy --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh realtime --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    qdrant: {
        railpackConfigPath: 'server/services/railway/qdrant/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install qdrant --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh qdrant --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'object-storage': {
        railpackConfigPath:
            'server/services/railway/object-storage/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install versitygw --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh object-storage --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-caddy': {
        railpackConfigPath:
            'server/services/railway/self-hosted-proxy/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install caddy --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh public-proxy --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    migrate: {
        railpackConfigPath: 'server/services/railway/migrate/railpack.json',
        buildCommand: `node server/launcher/cli.mjs install realtime --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `node server/launcher/cli.mjs prepare --mode railway --skip-seed --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-core': {
        railpackConfigPath: 'server/services/railway/core/railpack.json',
        buildCommand:
            'node scripts/build-tools/build-self-hosted-runtime.mjs && pnpm --dir server/services/railway/auth install --frozen-lockfile --prod && pnpm --dir server/services/railway/storage-gateway install --frozen-lockfile --prod',
        startCommand: `/bin/sh server/launcher/exec.sh core --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-server': {
        railpackConfigPath:
            'server/services/railway/self-hosted-server/railpack.json',
        buildCommand: 'node scripts/build-tools/build-self-hosted-runtime.mjs',
        preDeployCommand: [
            'node',
            'server/launcher/cli.mjs',
            'prepare',
            '--mode',
            'railway',
            '--skip-seed',
            '--skip-realtime',
            '--cache-dir',
            LAUNCHER_CACHE_DIR,
        ],
        startCommand: `/bin/sh server/launcher/exec.sh server --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-functions': {
        railpackConfigPath: 'server/services/railway/functions/railpack.json',
        buildCommand:
            'node scripts/build-tools/build-self-hosted-runtime.mjs --functions',
        startCommand: `/bin/sh server/launcher/exec.sh functions-always-on --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'functions-always-on': {
        railpackConfigPath: 'server/services/railway/functions/railpack.json',
        buildCommand:
            'node scripts/build-tools/build-self-hosted-runtime.mjs --functions',
        startCommand: `/bin/sh server/launcher/exec.sh functions-always-on --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'functions-serverless': {
        railpackConfigPath: 'server/services/railway/functions/railpack.json',
        buildCommand:
            'node scripts/build-tools/build-self-hosted-runtime.mjs --functions',
        startCommand: `/bin/sh server/launcher/exec.sh functions-serverless --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-storage-gateway': {
        railpackConfigPath:
            'server/services/railway/storage-gateway/railpack.json',
        buildCommand:
            'pnpm --dir server/services/railway/storage-gateway install --frozen-lockfile --prod',
        startCommand: `/bin/sh server/launcher/exec.sh storage-gateway --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-workers': {
        railpackConfigPath:
            'server/services/railway/background-workers/railpack.json',
        buildCommand: `pnpm run railway:build:background-workers && node server/launcher/cli.mjs install ffmpeg --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh workers --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-auth': {
        railpackConfigPath: 'server/services/railway/auth/railpack.json',
        buildCommand:
            'pnpm --dir server/services/railway/auth install --frozen-lockfile --prod',
        startCommand: `/bin/sh server/launcher/exec.sh auth --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
    'memex-provider-runtime': {
        railpackConfigPath:
            'server/services/railway/provider-runtime/railpack.json',
        buildCommand: `pnpm run railway:build:provider-runtime && node server/launcher/cli.mjs install muse --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
        startCommand: `/bin/sh server/launcher/exec.sh provider-runtime --mode railway --cache-dir ${LAUNCHER_CACHE_DIR}`,
    },
}
