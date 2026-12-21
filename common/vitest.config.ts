import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
    root: './common',
    resolve: {
        alias: [
            {
                find: /^@\//,
                replacement: `${resolve(__dirname, '../client/src')}/`,
            },
            {
                find: /^@app\/common\//,
                replacement: `${resolve(__dirname, 'src')}/`,
            },
        ],
    },
    test: {
        environment: 'happy-dom',
        include: [
            'src/features/**/*.test.ts',
            'src/features/**/*.test.tsx',
            'src/utils/**/*.test.ts',
        ],
    },
})
