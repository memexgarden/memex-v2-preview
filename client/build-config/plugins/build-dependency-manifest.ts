import { mkdir, readFile, writeFile } from 'fs/promises'
import { dirname } from 'path'
import type { Plugin } from 'vite'
import {
    dependencyManifestVersion,
    getDependencyManifestPath,
    isPathInside,
    normalizeDependencyPath,
} from '../dev/watch-dependency-filter.mjs'
import { isMissingFileError } from '../fs-errors'

export function createBuildDependencyManifestPlugin({
    rootDir,
    target,
    mergeWithExisting = false,
}: {
    rootDir: string
    target: string | undefined
    // Include dependencies from the existing manifest for this target.
    mergeWithExisting?: boolean
}): Plugin | null {
    if (!target) {
        return null
    }

    const manifestPath = getDependencyManifestPath(rootDir, target)

    return {
        name: 'write-build-dependency-manifest',
        async generateBundle() {
            const existingDependencies = mergeWithExisting
                ? await readExistingDependencies(manifestPath)
                : []
            const dependencies = Array.from(
                new Set(
                    [
                        ...existingDependencies,
                        ...Array.from(this.getModuleIds()),
                    ]
                        .map(
                            (moduleId) =>
                                moduleId.replace(/^\0+/, '').split('?')[0],
                        )
                        .filter(
                            (moduleId) => moduleId && moduleId.startsWith('/'),
                        )
                        .map(normalizeDependencyPath)
                        .filter((moduleId) => isPathInside(rootDir, moduleId)),
                ),
            ).sort()

            await mkdir(dirname(manifestPath), { recursive: true })
            await writeFile(
                manifestPath,
                `${JSON.stringify(
                    {
                        version: dependencyManifestVersion,
                        target,
                        generatedAt: new Date().toISOString(),
                        dependencies,
                    },
                    null,
                    4,
                )}\n`,
            )
        },
    }
}

async function readExistingDependencies(
    manifestPath: string,
): Promise<string[]> {
    const content = await readFile(manifestPath, 'utf8').catch(
        (error: unknown) => {
            if (isMissingFileError(error)) {
                return null
            }
            throw error
        },
    )
    if (!content) {
        return []
    }
    const manifest = JSON.parse(content) as { dependencies?: unknown }
    return Array.isArray(manifest.dependencies)
        ? manifest.dependencies.filter(
              (dependency): dependency is string =>
                  typeof dependency === 'string',
          )
        : []
}
