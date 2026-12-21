import { createHash } from 'crypto'
import { existsSync, readFileSync } from 'fs'
import {
    mkdir,
    readdir,
    readFile,
    rename,
    rm,
    stat,
    writeFile,
} from 'fs/promises'
import { createRequire } from 'module'
import { dirname, join, resolve } from 'path'
import type babel from '@rolldown/plugin-babel'
import { isMissingFileError } from '../fs-errors'
import { clientDir, repoRoot } from '../paths'

type BabelPlugin = Awaited<ReturnType<typeof babel>>
type TransformResult = { code?: string; map?: unknown } | undefined

// The React Compiler Babel pass is about 80 % of a cold build, and every
// build target runs it again over mostly the same modules. Its results are
// kept on disk, shared by all targets and runs. An entry is found by the
// hash of everything that decides the output: the module's code, id and
// type, the Vite environment, the plugin options, NODE_ENV/BABEL_ENV, the
// versions of the packages that transform, and the source of the local
// Babel plugin and of this cache. Anything else changing gives a new key, so
// a stale entry is never read.
const cacheRoot = resolve(repoRoot, 'node_modules/.cache/react-compiler-babel')
// Folders of other keys (older package versions or options) that were not
// written to for this long are removed.
const staleFolderMs = 7 * 24 * 60 * 60 * 1000
const cacheFormat = 1

const clientRequire = createRequire(resolve(clientDir, 'package.json'))

function packageVersion(fromRequire: NodeJS.Require, name: string) {
    let directory = dirname(fromRequire.resolve(name))
    while (directory !== dirname(directory)) {
        const manifestPath = join(directory, 'package.json')
        if (existsSync(manifestPath)) {
            const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
                name?: string
                version?: string
            }
            if (manifest.name === name && manifest.version) {
                return {
                    version: manifest.version,
                    require: createRequire(manifestPath),
                }
            }
        }
        directory = dirname(directory)
    }
    throw new Error(`Could not find the package.json of ${name}`)
}

function fileHash(path: string) {
    return createHash('sha256').update(readFileSync(path)).digest('hex')
}

function transformerFingerprint() {
    const pluginBabel = packageVersion(clientRequire, '@rolldown/plugin-babel')
    const pluginReact = packageVersion(clientRequire, '@vitejs/plugin-react')
    return {
        cacheFormat,
        '@rolldown/plugin-babel': pluginBabel.version,
        '@babel/core': packageVersion(pluginBabel.require, '@babel/core')
            .version,
        '@vitejs/plugin-react': pluginReact.version,
        'babel-plugin-react-compiler': packageVersion(
            pluginReact.require,
            'babel-plugin-react-compiler',
        ).version,
        nodeEnv: process.env.NODE_ENV ?? null,
        babelEnv: process.env.BABEL_ENV ?? null,
        sources: Object.fromEntries(
            [
                'client/build-config/plugins/react-babel.ts',
                'client/build-config/plugins/react-babel-cache.ts',
                'client/vite-plugins/ui-test-id-babel-plugin.mjs',
                'scripts/checks/react-compiler-config.mjs',
            ].map((path) => [path, fileHash(resolve(repoRoot, path))]),
        ),
    }
}

async function removeStaleFolders(activeFolder: string) {
    const entries = await readdir(cacheRoot, { withFileTypes: true }).catch(
        (error: unknown) => {
            if (isMissingFileError(error)) return []
            throw error
        },
    )
    for (const entry of entries) {
        const folder = join(cacheRoot, entry.name)
        if (!entry.isDirectory() || folder === activeFolder) continue
        try {
            const { mtimeMs } = await stat(folder)
            if (Date.now() - mtimeMs > staleFolderMs) {
                await rm(folder, { recursive: true, force: true })
            }
        } catch (error) {
            if (!isMissingFileError(error)) throw error
        }
    }
}

async function readEntry(path: string) {
    let content: string
    try {
        content = await readFile(path, 'utf8')
    } catch (error) {
        if (isMissingFileError(error)) return null
        throw error
    }
    try {
        return JSON.parse(content) as { result: TransformResult | null }
    } catch (error) {
        throw new Error(
            `The React Compiler cache entry ${path} is unreadable; delete ${cacheRoot} and build again.`,
            { cause: error },
        )
    }
}

// Entries are written to a temporary file and renamed, so concurrent builds
// never read a partial entry.
async function writeEntry(path: string, result: TransformResult) {
    await mkdir(dirname(path), { recursive: true })
    const temporaryPath = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
    await writeFile(temporaryPath, JSON.stringify({ result: result ?? null }))
    await rename(temporaryPath, path)
}

// Wraps the Babel plugin's transform with the disk cache. A watch build also
// keeps the results in memory, so an unchanged file costs no disk read on a
// rebuild.
export async function withReactBabelCache(
    pluginPromise: Promise<BabelPlugin>,
    options: Record<string, unknown>,
    { inMemory }: { inMemory: boolean },
): Promise<BabelPlugin> {
    const plugin = await pluginPromise
    if (
        typeof plugin.transform !== 'object' ||
        typeof plugin.transform.handler !== 'function'
    ) {
        throw new Error('The Babel plugin must expose a transform handler.')
    }
    const { handler } = plugin.transform
    const folderKey = createHash('sha256')
        .update(JSON.stringify({ ...transformerFingerprint(), options }))
        .digest('hex')
        .slice(0, 24)
    const folder = join(cacheRoot, folderKey)
    let pruned: Promise<void> | null = null
    const memory = new Map<string, { code: string; result: TransformResult }>()

    return {
        ...plugin,
        transform: {
            ...plugin.transform,
            async handler(code, id, opts) {
                const environmentName = this.environment?.name ?? null
                const moduleType = opts?.moduleType ?? null
                const memoryKey = `${environmentName}\0${moduleType}\0${id}`
                if (inMemory) {
                    const cached = memory.get(memoryKey)
                    if (cached?.code === code) {
                        return cached.result as Awaited<
                            ReturnType<typeof handler>
                        >
                    }
                }

                pruned ??= removeStaleFolders(folder)
                const entryKey = createHash('sha256')
                    .update(JSON.stringify([environmentName, moduleType, id]))
                    .update('\0')
                    .update(code)
                    .digest('hex')
                const entryPath = join(
                    folder,
                    entryKey.slice(0, 2),
                    `${entryKey.slice(2)}.json`,
                )
                const entry = await readEntry(entryPath)
                let result: TransformResult
                if (entry) {
                    result = entry.result ?? undefined
                } else {
                    result = (await handler.call(
                        this,
                        code,
                        id,
                        opts,
                    )) as TransformResult
                    await writeEntry(entryPath, result)
                }
                if (inMemory) memory.set(memoryKey, { code, result })
                await pruned
                return result as Awaited<ReturnType<typeof handler>>
            },
        },
    }
}
