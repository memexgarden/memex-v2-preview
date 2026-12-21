import { relative, resolve } from 'node:path'
import { normalizePath, type Plugin, type Rolldown } from 'vite'
import { clientDir } from '../paths'

/** Publishes the same static chunk graph Vite follows for lazy UI imports. */
export function lazyUIPreloadAssets(): Plugin {
    const loaderFile = normalizePath(
        resolve(clientDir, 'src/ui-scripts/lazy-ui-modules.ts'),
    )
    return {
        name: 'lazy-ui-preload-assets',
        apply: 'build',
        generateBundle: {
            order: 'post',
            handler(_options, bundle) {
                const chunks = Object.values(bundle).filter(
                    (output): output is Rolldown.OutputChunk =>
                        output.type === 'chunk',
                )
                const loader = chunks.find(
                    (chunk) => loaderFile in chunk.modules,
                )
                if (!loader) return

                const byName = new Map(
                    chunks.map((chunk) => [chunk.fileName, chunk]),
                )
                const collect = (entry: Rolldown.OutputChunk) => {
                    const graph = new Set([entry])
                    for (const chunk of graph) {
                        for (const file of chunk.imports) {
                            const imported = byName.get(file)
                            if (imported) graph.add(imported)
                        }
                    }
                    return graph
                }
                const bootChunks = collect(loader)
                const bootStyles = new Set(
                    [...bootChunks].flatMap((chunk) => [
                        ...(chunk.viteMetadata?.importedCss ?? []),
                    ]),
                )
                const assets: Record<string, string[]> = {}
                for (const source of this.getModuleInfo(loaderFile)
                    ?.dynamicallyImportedIds ?? []) {
                    const entry =
                        chunks.find(
                            (chunk) => chunk.facadeModuleId === source,
                        ) ?? chunks.find((chunk) => source in chunk.modules)
                    if (!entry || bootChunks.has(entry)) continue
                    const files = new Set<string>()
                    for (const chunk of collect(entry)) {
                        if (bootChunks.has(chunk)) continue
                        files.add('/' + chunk.fileName)
                        for (const css of chunk.viteMetadata?.importedCss ??
                            []) {
                            if (!bootStyles.has(css)) files.add('/' + css)
                        }
                    }
                    const key = normalizePath(
                        relative(resolve(clientDir, 'src/features'), source),
                    )
                    assets[key] = [...files]
                }
                this.emitFile({
                    type: 'asset',
                    fileName: loader.fileName + '.preloads.json',
                    source: JSON.stringify(assets),
                })
            },
        },
    }
}
