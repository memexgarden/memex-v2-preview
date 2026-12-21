import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import type { PluginOption } from 'vite'
import createUiTestIdBabelPlugin from '../../vite-plugins/ui-test-id-babel-plugin.mjs'
import { reactCompilerEnvironment } from '../../../scripts/checks/react-compiler-config.mjs'
import { repoRoot } from '../paths'
import { withReactBabelCache } from './react-babel-cache'

// The React plugin followed by the React Compiler and, when `includeTestIds`
// is set, the ui-test-id Babel pass.
export function createReactPlugins({
    includeTestIds,
}: {
    includeTestIds: boolean
}): PluginOption[] {
    const isWatchBuild = process.argv.includes('--watch')
    const babelPlugin = babel({
        presets: [
            reactCompilerPreset({
                environment: reactCompilerEnvironment,
            }),
        ],
        plugins: includeTestIds
            ? [
                  [
                      createUiTestIdBabelPlugin,
                      {
                          projectRoot: repoRoot,
                      },
                  ],
              ]
            : [],
    })

    return [
        react({ exclude: [/\.stories\.(t|j)sx?$/, /node_modules/] }),
        // `vite build --watch` re-runs every transform on each rebuild, so a
        // watch build also keeps the results in memory.
        withReactBabelCache(
            babelPlugin,
            { includeTestIds, reactCompilerEnvironment, repoRoot },
            { inMemory: isWatchBuild },
        ),
    ]
}
