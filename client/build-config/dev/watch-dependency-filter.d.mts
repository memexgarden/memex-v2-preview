export const dependencyManifestVersion: 1
export function getDependencyManifestPath(
    rootDir: string,
    target: string,
): string
export function normalizeDependencyPath(filePath: string): string
export function isPathInside(parentPath: string, childPath: string): boolean
