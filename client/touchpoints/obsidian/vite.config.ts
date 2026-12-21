import { resolve } from 'path'
import { defineConfig } from 'vite'
import { resolveBuildContext } from '../../build-config/context'
import {
    getObsidianFontAssetPaths,
    runObsidianPostBuild,
} from '../../build-config/obsidian/post-build'
import { clientDir } from '../../build-config/paths'
import { createClientConfig } from '../../build-config/preset'

export default defineConfig(async ({ mode, command }) => {
    const ctx = await resolveBuildContext({
        mode,
        command,
        touchpoint: 'obsidian',
    })
    const obsidianFontAssetPaths = await getObsidianFontAssetPaths(clientDir)

    return createClientConfig({
        ctx,
        input: {
            obsidian: resolve(clientDir, 'touchpoints/obsidian/main.tsx'),
        },
        entryFileNames: { obsidian: 'main.js' },
        format: 'cjs',
        preserveEntrySignatures: 'exports-only',
        exports: 'default',
        external: ['obsidian'],
        pluginsAfterSsl: [
            {
                name: 'copy-assets',
                closeBundle: () =>
                    runObsidianPostBuild(ctx, obsidianFontAssetPaths),
            },
        ],
    })
})
