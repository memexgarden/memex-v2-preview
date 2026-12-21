import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
    root: __dirname,
    resolve: {
        alias: {
            '~': resolve(__dirname, 'src'),
        },
    },
    test: {
        name: 'mobile',
        globals: true,
        environment: 'happy-dom',
        include: ['src/**/*.test.ts', 'plugins/**/*.test.ts'],
        fileParallelism: false,
        env: {
            METADATA_SERVER_DETECTION: 'none',
            EXPO_PUBLIC_ENV: 'test',
        },
    },
    define: {
        'import.meta.env.EXPO_PUBLIC_USE_EMULATOR': JSON.stringify(true),
        'import.meta.env.EXPO_PUBLIC_ENV': JSON.stringify('test'),
    },
})
