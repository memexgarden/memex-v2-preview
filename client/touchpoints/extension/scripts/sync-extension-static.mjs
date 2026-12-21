import { dirname, resolve } from 'path'
import process from 'node:process'
import { fileURLToPath } from 'url'
import {
    getExtensionDevOutDir,
    syncExtensionStaticFiles,
} from './extension-static.mjs'

const __dirname = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const mode = process.env.MODE || 'development'
const isDevWatcher = process.env.MEMEX_EXTENSION_DEV_WATCH === 'true'
const configuredProductionOutDir = process.env.MEMEX_EXTENSION_OUT_DIR
    ? resolve(__dirname, process.env.MEMEX_EXTENSION_OUT_DIR)
    : undefined

syncExtensionStaticFiles({
    appDir: __dirname,
    mode,
    ...(mode === 'production'
        ? configuredProductionOutDir
            ? { outDir: configuredProductionOutDir }
            : {}
        : { outDir: getExtensionDevOutDir(__dirname) }),
    includeDevHotUiResources: isDevWatcher || mode !== 'production',
    writeStaticSyncToken: true,
}).catch((error) => {
    console.error('Failed to sync extension static files:', error)
    process.exit(1)
})
