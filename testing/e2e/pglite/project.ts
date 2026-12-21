import type { TargetApp } from 'e2e'
import { resolve } from 'node:path'

export const testPublishableKey = 'sb_publishable_memex_pglite_e2e'

export const webApp: TargetApp = {
    url: 'http://127.0.0.1:0',
    command: {
        executable: 'pnpm',
        args: [
            '--dir',
            resolve(process.env.E2E_APP_ROOT ?? process.cwd()),
            'exec',
            'tsx',
            '--tsconfig',
            'server/tsconfig.json',
            'testing/e2e/pglite/start-app.ts',
            '{port}',
        ],
        inheritEnv: [],
        startupTimeout: 60_000,
        log: 'testing/e2e/.artifacts/app.log',
    },
}
