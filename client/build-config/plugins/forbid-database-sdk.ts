import type { Plugin } from 'vite'
import { normalizeDependencyPath } from '../dev/watch-dependency-filter.mjs'

export function createForbiddenDatabaseSdkDependencyPlugin({
    rootDir,
    target,
}: {
    rootDir: string
    target: string | undefined
}): Plugin | null {
    const protectedTargets = new Set<string | undefined>(['content-script'])
    if (!protectedTargets.has(target)) {
        return null
    }

    return {
        name: 'forbid-database-sdk-in-thin-runtime',
        generateBundle() {
            const moduleIds = Array.from(this.getModuleIds())
            const forbiddenModuleIds = moduleIds
                .map((moduleId) => moduleId.replace(/^\0+/, '').split('?')[0])
                .filter((moduleId) =>
                    /[/\\]node_modules[/\\]@supabase[/\\]/.test(moduleId),
                )
            const forbiddenModules = forbiddenModuleIds
                .map((moduleId) =>
                    normalizeDependencyPath(moduleId).replace(
                        `${normalizeDependencyPath(rootDir)}/`,
                        '',
                    ),
                )
                .sort()

            if (forbiddenModules.length > 0) {
                const firstPartyImporterIds = Array.from(
                    new Set(
                        forbiddenModuleIds.flatMap(
                            (moduleId) =>
                                this.getModuleInfo(moduleId)?.importers ?? [],
                        ),
                    ),
                )
                    .map(
                        (moduleId) =>
                            moduleId.replace(/^\0+/, '').split('?')[0],
                    )
                    .filter(
                        (moduleId) =>
                            moduleId.startsWith('/') &&
                            !/[/\\]node_modules[/\\]@supabase[/\\]/.test(
                                moduleId,
                            ),
                    )
                const importerChains = firstPartyImporterIds
                    .map((moduleId) => {
                        const queue: string[][] = [[moduleId]]
                        const visited = new Set([moduleId])
                        while (queue.length > 0) {
                            const chain = queue.shift() as string[]
                            const current = chain[chain.length - 1]
                            const info = this.getModuleInfo(current)
                            if (info?.isEntry) {
                                return chain.reverse()
                            }
                            for (const importer of info?.importers ?? []) {
                                if (!visited.has(importer)) {
                                    visited.add(importer)
                                    queue.push([...chain, importer])
                                }
                            }
                        }
                        return [moduleId]
                    })
                    .map((chain) =>
                        chain.map((moduleId) =>
                            normalizeDependencyPath(moduleId).replace(
                                `${normalizeDependencyPath(rootDir)}/`,
                                '',
                            ),
                        ),
                    )
                const firstPartyImporters = firstPartyImporterIds
                    .map((moduleId) =>
                        normalizeDependencyPath(moduleId).replace(
                            `${normalizeDependencyPath(rootDir)}/`,
                            '',
                        ),
                    )
                    .sort()
                throw new Error(
                    [
                        `Database SDK modules are not allowed in the ${target} bundle.`,
                        'Route backend access through background/mobile bridge services instead.',
                        ...firstPartyImporters.map(
                            (moduleId) => `Importer: ${moduleId}`,
                        ),
                        ...importerChains.map(
                            (chain) => `Import chain: ${chain.join(' -> ')}`,
                        ),
                        ...forbiddenModules.map((moduleId) => `- ${moduleId}`),
                    ].join('\n'),
                )
            }
        },
    }
}
