import { defineConfig } from 'vite'
import { resolve, dirname } from 'path'
import fs from 'fs'
import { createRequire } from 'module'

const require = createRequire(import.meta.url)
const entitiesRoot = dirname(dirname(dirname(require.resolve('entities'))))

export default defineConfig({
    resolve: {
        alias: {
            '~': resolve(__dirname, 'src'),
            'entities/decode': resolve(entitiesRoot, 'dist/esm/decode.js'),
            'entities/encode': resolve(entitiesRoot, 'dist/esm/encode.js'),
        },
    },
    ssr: {
        noExternal: true,
    },
})
