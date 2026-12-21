import { defineConfig } from 'vitest/config'
import { resolve } from 'path'
import react from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import createUiTestIdBabelPlugin from './vite-plugins/ui-test-id-babel-plugin.mjs'

export default defineConfig({
    root: __dirname,
    plugins: [
        react(),
        babel({
            plugins: [
                [
                    createUiTestIdBabelPlugin,
                    { projectRoot: resolve(__dirname, '..') },
                ],
            ],
        }),
    ],
    resolve: {
        alias: [
            {
                find: '@/functions',
                replacement: resolve(__dirname, '../server/src/functions'),
            },
            {
                find: /^@\//,
                replacement: `${resolve(__dirname, 'src')}/`,
            },
            {
                find: /^@app\/common\//,
                replacement: `${resolve(__dirname, '../common/src')}/`,
            },
            {
                find: /^~\//,
                replacement: '',
                customResolver(source, importer) {
                    const backendSource = resolve(__dirname, '../server/src')
                    const sourceRoot = importer?.startsWith(`${backendSource}/`)
                        ? backendSource
                        : resolve(__dirname, 'src')
                    return this.resolve(resolve(sourceRoot, source), importer, {
                        skipSelf: true,
                    })
                },
            },
        ],
    },
    test: {
        name: 'app',
        globals: true,
        environment: 'node',
        include: [
            'build-config/**/*.test.ts',
            'src/**/*.test.ts',
            'src/**/*.test.tsx',
            'touchpoints/{web,extension,in-page-runtimes,obsidian,bookmarklet}/**/*.test.{ts,tsx}',
        ],
        setupFiles: ['src/features/testing/vitest-console-filter.setup.ts'],
        fileParallelism: false,
        env: {
            METADATA_SERVER_DETECTION: 'none',
            VITE_MEMEX_PUBLIC_ORIGIN: 'http://127.0.0.1:54321',
            MEMEX_PUBLIC_ORIGIN: 'http://127.0.0.1:54321',
            MEMEX_SOCIAL_PROVIDER_MODE: 'disabled',
        },
    },
    define: {
        'import.meta.env.VITE_USE_EMULATOR': true,
        'import.meta.env.VITE_IS_BOOKMARKLET': false,
    },
})
