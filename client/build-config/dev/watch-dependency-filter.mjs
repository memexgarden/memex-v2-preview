import { readFile } from 'fs/promises'
import { isAbsolute, relative, resolve } from 'path'

export const dependencyManifestVersion = 1

export function sanitizeDependencyManifestTarget(target) {
    return String(target || 'default').replaceAll(/[^a-zA-Z0-9_.-]/g, '-')
}

export function getDependencyManifestPath(rootDir, target) {
    return resolve(
        rootDir,
        'build/client/vite-build-watch/dependencies',
        `${sanitizeDependencyManifestTarget(target)}.json`,
    )
}

export function normalizeDependencyPath(filePath) {
    const withoutQuery = filePath.split('?')[0]
    return resolve(withoutQuery)
}

export function isPathInside(parentPath, childPath) {
    const pathDifference = relative(parentPath, childPath)
    return (
        pathDifference === '' ||
        (!pathDifference.startsWith('..') && !isAbsolute(pathDifference))
    )
}

export function shouldUseDependencyFilter(value) {
    const normalizedValue = value?.toLowerCase()
    return (
        normalizedValue === 'true' ||
        normalizedValue === '1' ||
        normalizedValue === 'yes'
    )
}

export async function readDependencyManifest(manifestPath) {
    const parsed = JSON.parse(await readFile(manifestPath, 'utf8'))
    if (
        parsed?.version !== dependencyManifestVersion ||
        !Array.isArray(parsed.dependencies)
    ) {
        throw new Error('Invalid Vite dependency manifest')
    }

    return new Set(parsed.dependencies.map(normalizeDependencyPath))
}

export function shouldAcceptSourceChangeForDependencies({
    changedPath,
    dependencyPaths,
    sourceRoots,
}) {
    const normalizedChangedPath = resolve(changedPath)

    if (
        !sourceRoots.some((sourceRoot) =>
            isPathInside(resolve(sourceRoot), normalizedChangedPath),
        )
    ) {
        return { accepted: true, reason: 'outside dependency-filtered roots' }
    }

    if (dependencyPaths.has(normalizedChangedPath)) {
        return { accepted: true, reason: 'target dependency' }
    }

    for (const dependencyPath of dependencyPaths) {
        if (isPathInside(normalizedChangedPath, dependencyPath)) {
            return {
                accepted: true,
                reason: 'ambiguous parent directory event',
            }
        }
    }

    return { accepted: false, reason: 'unrelated source file' }
}

export async function getDependencyFilteredWatchDecision({
    changedPath,
    isEnabled,
    manifestPath,
    sourceRoots,
}) {
    if (
        !sourceRoots.some((sourceRoot) =>
            isPathInside(resolve(sourceRoot), resolve(changedPath)),
        )
    ) {
        return { accepted: true, reason: 'always-watched input' }
    }

    if (!isEnabled) {
        return { accepted: true, reason: 'dependency filter disabled' }
    }

    try {
        const dependencyPaths = await readDependencyManifest(manifestPath)
        return shouldAcceptSourceChangeForDependencies({
            changedPath,
            dependencyPaths,
            sourceRoots,
        })
    } catch (error) {
        return {
            accepted: true,
            reason:
                error?.code === 'ENOENT'
                    ? 'dependency manifest missing'
                    : 'dependency manifest unreadable',
        }
    }
}
