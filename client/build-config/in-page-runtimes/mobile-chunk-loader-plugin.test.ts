import { mkdtemp, rm, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { build, type Rollup } from 'vite'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { MobileSidebarChunksRequestMessage } from '@/features/mobile-browser/ui/mobile-browser-messages'
import {
    installSidebarChunkLoader,
    SIDEBAR_RUNTIME_SHARED_MODULE_IDS as RUNTIME_SHARED_MODULE_IDS,
    type SidebarChunkRegistry,
    type SidebarChunkRegistryGlobal,
} from '../../touchpoints/in-page-runtimes/sidebar-runtime/chunk-loader'
import {
    createMobileChunkLoaderPlugin,
    rewriteDynamicChunkImports,
    transformChunkBundle,
} from './mobile-chunk-loader-plugin'
import {
    SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME,
    SIDEBAR_RUNTIME_SHARED_MODULE_IDS,
    type SidebarRuntimeDrawerBuildMeta,
} from './sidebar-runtime-stages'

// A drawer-shaped app: the entry shares React with the core stage, two lazy
// chunks share a common chunk, and one lazy chunk reads code the entry holds.
const FIXTURES: Record<string, string> = {
    'entry.js': `
        import React, { useState } from 'react'
        import { jsx } from 'react/jsx-runtime'
        import { fromEntry } from './from-entry.js'
        globalThis.__chunkTest = {
            entryReact: React,
            entryUseState: useState,
            entryJsx: jsx,
            fromEntry,
            loadFirst: () => import('./lazy-first.js').then((m) => m.first()),
            loadSecond: () => import('./lazy-second.js').then((m) => m.second()),
        }
    `,
    'from-entry.js': `export const fromEntry = (value) => 'entry:' + value`,
    'common.js': `
        import { useEffect } from 'react'
        export const common = (value) => 'common:' + value
        export const commonUseEffect = useEffect
    `,
    'lazy-first.js': `
        import { common, commonUseEffect } from './common.js'
        import { fromEntry } from './from-entry.js'
        export const first = () => ({
            value: fromEntry(common('first')),
            useEffect: commonUseEffect,
            loadNested: () => import('./lazy-nested.js').then((m) => m.nested),
        })
    `,
    'lazy-second.js': `
        import { common } from './common.js'
        export const second = () => common('second')
    `,
    'lazy-nested.js': `export const nested = 'nested'`,
}

const fakeReact = {
    useState: () => 'fake-use-state',
    useEffect: () => 'fake-use-effect',
}
const fakeJsxRuntime = { jsx: () => 'fake-jsx' }

interface ChunkTestResult {
    entryReact: unknown
    entryUseState: unknown
    entryJsx: unknown
    loadFirst(): Promise<{
        value: string
        useEffect: unknown
        loadNested(): Promise<string>
    }>
    loadSecond(): Promise<string>
}

type TestGlobal = SidebarChunkRegistryGlobal & {
    __chunkTest?: ChunkTestResult
}

let fixtureDir: string

beforeAll(async () => {
    fixtureDir = await mkdtemp(join(tmpdir(), 'memex-chunk-loader-'))
    for (const [fileName, source] of Object.entries(FIXTURES)) {
        await writeFile(join(fixtureDir, fileName), source)
    }
})

afterAll(async () => {
    await rm(fixtureDir, { recursive: true, force: true })
})

afterEach(() => {
    const global = globalThis as TestGlobal
    global.__memexSidebarChunks?.reset()
    delete global.__chunkTest
})

async function buildDrawerFixture(minify: boolean) {
    const result = await build({
        configFile: false,
        root: fixtureDir,
        logLevel: 'silent',
        plugins: [createMobileChunkLoaderPlugin()],
        build: {
            write: false,
            minify,
            modulePreload: false,
            rollupOptions: {
                input: { drawer: join(fixtureDir, 'entry.js') },
                external: [...SIDEBAR_RUNTIME_SHARED_MODULE_IDS],
                output: {
                    format: 'cjs',
                    entryFileNames: 'sidebar-runtime-drawer.js',
                    chunkFileNames: 'sidebar-runtime-chunks/[name]-[hash].js',
                },
            },
        },
    })
    const outputs = (Array.isArray(result) ? result[0] : result) as {
        output: Array<Rollup.OutputChunk | Rollup.OutputAsset>
    }
    const scripts = new Map<string, string>()
    let meta: SidebarRuntimeDrawerBuildMeta | null = null
    for (const output of outputs.output) {
        if (output.type === 'chunk') {
            scripts.set(output.fileName, output.code)
        } else if (output.fileName === SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME) {
            meta = JSON.parse(String(output.source))
        }
    }
    if (!meta) {
        throw new Error('The build emitted no drawer meta file')
    }
    return { scripts, meta }
}

// What `injectJavaScript` does: runs the script as a classic script.
function inject(source: string) {
    new Function(source)()
}

function getStaticClosure(graph: Record<string, string[]>, chunkId: string) {
    const closure: string[] = []
    const visit = (id: string) => {
        if (closure.includes(id)) return
        closure.push(id)
        for (const dependency of graph[id] ?? []) visit(dependency)
    }
    visit(chunkId)
    return closure
}

/** Installs the registry with an app that injects requested chunks. */
function installWithFakeApp(scripts: Map<string, string>) {
    const requests: MobileSidebarChunksRequestMessage[] = []
    const registry: SidebarChunkRegistry = installSidebarChunkLoader({
        runtimeVersion: 'test-version',
        postMessage: (message) => {
            requests.push(message)
            setTimeout(() => {
                inject(
                    message.chunkIds
                        .map((chunkId) => {
                            const script = scripts.get(chunkId)
                            if (!script) {
                                throw new Error(`No script for ${chunkId}`)
                            }
                            return script
                        })
                        .join('\n'),
                )
                registry.completeRequest(message.requestId)
            }, 0)
        },
    })
    registry.registerSharedModules({
        react: fakeReact,
        'react/jsx-runtime': fakeJsxRuntime,
    })
    return { registry, requests }
}

describe('mobile chunk loader plugin', () => {
    it('shares its module ids with the runtime registry', () => {
        expect([...SIDEBAR_RUNTIME_SHARED_MODULE_IDS]).toEqual([
            ...RUNTIME_SHARED_MODULE_IDS,
        ])
    })

    it.each([false, true])(
        'runs a built drawer through the registry (minify: %s)',
        async (minify) => {
            const { scripts, meta } = await buildDrawerFixture(minify)
            expect(meta.entryChunkId).toBe('sidebar-runtime-drawer.js')
            expect(meta.chunks).toEqual(Array.from(scripts.keys()))
            for (const script of scripts.values()) {
                expect(script).toMatch(
                    /^globalThis\.__memexSidebarChunks\.(define|setChunkGraph)\(/,
                )
                expect(script).not.toMatch(
                    /Promise\.resolve\(\)\.then\([^)]*\)\s*=>\s*require\(/,
                )
            }

            const { requests } = installWithFakeApp(scripts)
            // The app injects the drawer with its entry dependencies.
            inject(
                [
                    ...getStaticClosure(
                        meta.staticGraph,
                        meta.entryChunkId,
                    ).slice(1),
                    meta.entryChunkId,
                ]
                    .map((chunkId) => scripts.get(chunkId))
                    .join('\n'),
            )

            const result = (globalThis as TestGlobal).__chunkTest
            if (!result) {
                throw new Error('The drawer entry did not run')
            }
            expect(result.entryReact).toBe(fakeReact)
            expect(result.entryUseState).toBe(fakeReact.useState)
            expect(result.entryJsx).toBe(fakeJsxRuntime.jsx)
            expect(requests).toHaveLength(0)

            // Two loads at once ask the app once.
            const [first, firstAgain] = await Promise.all([
                result.loadFirst(),
                result.loadFirst(),
            ])
            expect(first.value).toBe('entry:common:first')
            expect(firstAgain.value).toBe(first.value)
            expect(first.useEffect).toBe(fakeReact.useEffect)
            const firstChunkIds = requests[0].chunkIds
            expect(requests).toHaveLength(1)
            expect(requests[0].runtimeVersion).toBe('test-version')
            expect(firstChunkIds.length).toBeGreaterThanOrEqual(2)

            expect(await first.loadNested()).toBe('nested')
            expect(requests).toHaveLength(2)

            // The common chunk is loaded already; only `lazy-second` is new.
            expect(await result.loadSecond()).toBe('common:second')
            expect(requests).toHaveLength(3)
            expect(requests[2].chunkIds).toHaveLength(1)
            expect(firstChunkIds).not.toContain(requests[2].chunkIds[0])
        },
    )
})

describe('rewriteDynamicChunkImports', () => {
    const chunkIds = new Set(['sidebar-runtime-chunks/a.js', 'entry.js'])

    it('rewrites the forms Rolldown emits', () => {
        const code = [
            'Promise.resolve().then(() => require("./sidebar-runtime-chunks/a.js"))',
            'Promise.resolve().then(()=>e.a(require("./sidebar-runtime-chunks/a.js").default))',
            'Promise.resolve().then(function() { return require("./sidebar-runtime-chunks/a.js") })',
        ].join(';')
        const rewritten = rewriteDynamicChunkImports(
            {
                fileName: 'entry.js',
                code,
                imports: [],
                dynamicImports: ['sidebar-runtime-chunks/a.js'],
            },
            chunkIds,
        )
        expect(rewritten).not.toContain('Promise.resolve()')
        expect(
            rewritten.match(
                /globalThis\.__memexSidebarChunks\.import\("sidebar-runtime-chunks\/a\.js"\)\.then\(/g,
            ),
        ).toHaveLength(3)
    })

    it('fails the build for a dynamic import it did not rewrite', () => {
        expect(() =>
            rewriteDynamicChunkImports(
                {
                    fileName: 'entry.js',
                    code: 'import("./sidebar-runtime-chunks/a.js")',
                    imports: [],
                    dynamicImports: ['sidebar-runtime-chunks/a.js'],
                },
                chunkIds,
            ),
        ).toThrow(/not rewritten: sidebar-runtime-chunks\/a\.js/)
    })

    it('fails the build for a module the core stage does not share', () => {
        const chunk = {
            type: 'chunk',
            fileName: 'entry.js',
            code: 'require("lodash")',
            isEntry: true,
            imports: ['lodash'],
            dynamicImports: [],
        } as unknown as Rollup.OutputChunk
        expect(() =>
            transformChunkBundle(
                { 'entry.js': chunk },
                { sharedModuleIds: ['react'] },
            ),
        ).toThrow(/does not share: lodash/)
    })
})

describe('sidebar chunk registry', () => {
    it('runs circular static dependencies once, with partial exports', () => {
        const registry = installSidebarChunkLoader({ postMessage: () => {} })
        const order: string[] = []
        registry.setChunkGraph({
            'entry.js': ['chunks/a.js'],
            'chunks/a.js': ['chunks/b.js'],
            'chunks/b.js': ['chunks/a.js'],
        })
        registry.define('chunks/a.js', (require, exports) => {
            order.push('a')
            const b = require('./b.js') as { b: () => string }
            ;(exports as { a: () => string }).a = () => `a+${b.b()}`
        })
        registry.define('chunks/b.js', (require, exports) => {
            order.push('b')
            const a = require('./a.js') as { a?: () => string }
            ;(exports as { b: () => string }).b = () =>
                a.a ? 'b-after-a' : 'b'
        })
        registry.define('entry.js', (require, exports) => {
            const a = require('./chunks/a.js') as { a: () => string }
            ;(exports as { value: string }).value = a.a()
        })
        expect(registry.runEntry('entry.js')).toEqual({ value: 'a+b-after-a' })
        expect(order).toEqual(['a', 'b'])
    })

    it('refuses to run an entry whose static dependencies are missing', () => {
        const registry = installSidebarChunkLoader({ postMessage: () => {} })
        registry.setChunkGraph({ 'entry.js': ['chunks/a.js'] })
        registry.define('entry.js', () => {})
        expect(() => registry.runEntry('entry.js')).toThrow(
            /missing chunks: chunks\/a\.js/,
        )
    })

    it('rejects a load the app failed, and can retry it', async () => {
        const requests: MobileSidebarChunksRequestMessage[] = []
        const registry = installSidebarChunkLoader({
            postMessage: (message) => requests.push(message),
        })
        registry.setChunkGraph({ 'chunks/a.js': [] })
        const failed = registry.import('chunks/a.js')
        registry.failRequest(requests[0].requestId, 'offline')
        await expect(failed).rejects.toThrow(/chunks\/a\.js.*offline/)

        const retried = registry.import('chunks/a.js')
        expect(requests).toHaveLength(2)
        registry.define('chunks/a.js', (_require, exports) => {
            ;(exports as { a: number }).a = 1
        })
        registry.completeRequest(requests[1].requestId)
        await expect(retried).resolves.toEqual({ a: 1 })
    })

    it('rejects when the app answers without the chunk', async () => {
        const requests: MobileSidebarChunksRequestMessage[] = []
        const registry = installSidebarChunkLoader({
            postMessage: (message) => requests.push(message),
        })
        const load = registry.import('chunks/a.js')
        registry.completeRequest(requests[0].requestId)
        await expect(load).rejects.toThrow(/did not inject.*chunks\/a\.js/)
    })

    it('rejects pending loads on reset and removes the global', async () => {
        const registry = installSidebarChunkLoader({ postMessage: () => {} })
        const load = registry.import('chunks/a.js')
        registry.reset()
        await expect(load).rejects.toThrow(/removed/)
        expect((globalThis as TestGlobal).__memexSidebarChunks).toBeUndefined()
    })

    it('rejects a require of a module the core stage does not share', () => {
        const registry = installSidebarChunkLoader({ postMessage: () => {} })
        registry.define('entry.js', (require) => {
            require('lodash')
        })
        expect(() => registry.runEntry('entry.js')).toThrow(/requires "lodash"/)
    })
})
