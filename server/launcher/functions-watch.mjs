import { unwatchFile, watchFile } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { loadLauncherConfig } from './config.mjs'
import { applyRuntimeModeOverrides } from './service-overrides.mjs'
import { buildServiceRegistry } from './services.mjs'
import { startServices, stopServices, tailServiceLogs } from './supervisor.mjs'

export async function runFunctionsWatch({ config, flags }) {
    const functionServices = ['core']
    const watchedPaths = [
        path.join(config.repoRoot, 'server/functions/functions.json'),
        path.join(config.repoRoot, 'server/services/local/.env'),
        path.join(config.repoRoot, 'server/functions/.env'),
        path.join(config.repoRoot, 'server/.env.local'),
        path.join(
            config.repoRoot,
            'dist/server/self-hosted/functions/always-on/manifest.json',
        ),
        path.join(
            config.repoRoot,
            'dist/server/self-hosted/functions/serverless/manifest.json',
        ),
    ]
    let debounceTimer = null
    let reloadChain = Promise.resolve()
    let stopped = false

    const scheduleReload = () => {
        if (stopped) return
        if (debounceTimer) clearTimeout(debounceTimer)
        debounceTimer = setTimeout(() => {
            reloadChain = reloadChain
                .then(async () => {
                    if (stopped) return
                    process.stdout.write(
                        '[launcher] Reloading local functions services after bundle/config change...\n',
                    )
                    const freshConfig = await loadLauncherConfig({
                        repoRoot: config.repoRoot,
                        mode: config.mode,
                        homeDir: config.homeDir,
                        cacheDir: config.cacheDir,
                        dataDir: config.dataDir,
                        stateDir: config.stateDir,
                        envFile:
                            typeof flags['env-file'] === 'string'
                                ? flags['env-file']
                                : undefined,
                        portOffset: config.portOffset,
                    })
                    const freshRegistry = await applyRuntimeModeOverrides(
                        await buildServiceRegistry(freshConfig),
                        freshConfig,
                    )
                    await stopServices({
                        config: freshConfig,
                        registry: freshRegistry,
                        targets: functionServices,
                    })
                    await startServices({
                        config: freshConfig,
                        registry: freshRegistry,
                        targets: functionServices,
                        foreground: false,
                        noDeps: true,
                    })
                })
                .catch((error) => {
                    process.stderr.write(
                        `[launcher] Functions reload failed: ${error instanceof Error ? error.message : String(error)}\n`,
                    )
                })
        }, 800)
    }

    for (const watchPath of watchedPaths) {
        watchFile(watchPath, { interval: 500 }, (curr, prev) => {
            if (curr.mtimeMs !== prev.mtimeMs || curr.size !== prev.size) {
                scheduleReload()
            }
        })
    }

    const cleanup = () => {
        stopped = true
        if (debounceTimer) clearTimeout(debounceTimer)
        for (const watchPath of watchedPaths) {
            unwatchFile(watchPath)
        }
    }
    process.once('SIGINT', cleanup)
    process.once('SIGTERM', cleanup)

    try {
        await Promise.all(
            functionServices.map((serviceName) =>
                tailServiceLogs({
                    config,
                    serviceName,
                    follow: true,
                    lines: 40,
                }),
            ),
        )
    } finally {
        cleanup()
        await reloadChain
    }
}
