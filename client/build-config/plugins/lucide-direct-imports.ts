import { readFileSync } from 'fs'
import { createRequire } from 'module'
import { dirname, extname, resolve } from 'path'
import { parseSync, type Plugin } from 'vite'
import { clientDir } from '../paths'

interface DirectImportTarget {
    specifier: string
    imported: string
}

interface TextReplacement {
    start: number
    end: number
    text: string
}

const SCRIPT_EXTENSIONS = new Set([
    '.js',
    '.jsx',
    '.mjs',
    '.ts',
    '.tsx',
    '.mts',
])
const clientRequire = createRequire(resolve(clientDir, 'package.json'))

let cachedExportMap: Map<string, DirectImportTarget> | null = null

function isLucideBarrelSpecifier(specifier: string): boolean {
    return specifier === 'lucide-react' || specifier === 'lucide-react/icons'
}

function toDirectSpecifier(moduleRequest: string): string | null {
    const iconMatch = /^\.\/icons\/([^/]+)\.mjs$/.exec(moduleRequest)
    if (iconMatch) {
        return `lucide-react/icons/${iconMatch[1]}`
    }
    if (moduleRequest.startsWith('./') && !moduleRequest.includes('..')) {
        return `lucide-react/dist/esm/${moduleRequest.slice(2)}`
    }
    return null
}

// Read the installed package's ESM barrel so aliases (e.g. `Loader2Icon`,
// `MoreHorizontal`, `FingerprintIcon`) resolve to their exact subpath modules.
function getLucideExportMap(): Map<string, DirectImportTarget> {
    if (cachedExportMap) {
        return cachedExportMap
    }

    const packageJsonPath = clientRequire.resolve('lucide-react/package.json')
    const barrelPath = resolve(
        dirname(packageJsonPath),
        'dist/esm/lucide-react.mjs',
    )
    const barrelSource = readFileSync(barrelPath, 'utf8')
    const parsed = parseSync(barrelPath, barrelSource)
    if (parsed.errors.length > 0) {
        throw new Error(
            `Failed to parse ${barrelPath}: ${parsed.errors[0].message}`,
        )
    }

    const exportMap = new Map<string, DirectImportTarget>()
    for (const staticExport of parsed.module.staticExports) {
        for (const entry of staticExport.entries) {
            const moduleRequest = entry.moduleRequest?.value
            if (
                !moduleRequest ||
                entry.importName.kind !== 'Name' ||
                !entry.importName.name ||
                entry.exportName.kind !== 'Name' ||
                !entry.exportName.name
            ) {
                continue
            }

            const specifier = toDirectSpecifier(moduleRequest)
            if (!specifier) {
                continue
            }

            exportMap.set(entry.exportName.name, {
                specifier,
                imported: entry.importName.name,
            })
        }
    }

    if (exportMap.size === 0) {
        throw new Error(
            `No re-exported icons found in ${barrelPath}; check lucide-react package layout.`,
        )
    }

    cachedExportMap = exportMap
    return exportMap
}

function formatNamedSpecifier(sourceName: string, aliasName: string): string {
    return sourceName === aliasName
        ? sourceName
        : `${sourceName} as ${aliasName}`
}

function formatDirectImport(
    target: DirectImportTarget,
    localName: string,
): string {
    if (target.imported === 'default') {
        return `import ${localName} from ${JSON.stringify(target.specifier)};`
    }
    return `import { ${formatNamedSpecifier(target.imported, localName)} } from ${JSON.stringify(target.specifier)};`
}

function formatDirectExport(
    target: DirectImportTarget,
    exportedName: string,
): string {
    if (target.imported === 'default') {
        return `export { default as ${exportedName} } from ${JSON.stringify(target.specifier)};`
    }
    return `export { ${formatNamedSpecifier(target.imported, exportedName)} } from ${JSON.stringify(target.specifier)};`
}

function rewriteLucideBarrelReferences(
    filePath: string,
    code: string,
    exportMap: Map<string, DirectImportTarget>,
): string | null {
    const parsed = parseSync(filePath, code)
    if (parsed.errors.length > 0) {
        return null
    }

    const replacements: TextReplacement[] = []

    for (const staticImport of parsed.module.staticImports) {
        const sourceSpecifier = staticImport.moduleRequest.value
        if (
            !isLucideBarrelSpecifier(sourceSpecifier) ||
            staticImport.entries.length === 0
        ) {
            continue
        }
        if (
            staticImport.entries.some(
                (entry) =>
                    entry.importName.kind !== 'Name' || !entry.importName.name,
            )
        ) {
            continue
        }
        if (staticImport.entries.every((entry) => entry.isType)) {
            continue
        }

        const rewrittenLines: string[] = []
        const typeSpecifiers: string[] = []
        const remainingValueSpecifiers: string[] = []

        for (const entry of staticImport.entries) {
            const importedName = entry.importName.name!
            const localName = entry.localName.value
            if (entry.isType) {
                typeSpecifiers.push(
                    formatNamedSpecifier(importedName, localName),
                )
                continue
            }

            const target = exportMap.get(importedName)
            if (target) {
                rewrittenLines.push(formatDirectImport(target, localName))
            } else {
                remainingValueSpecifiers.push(
                    formatNamedSpecifier(importedName, localName),
                )
            }
        }

        if (rewrittenLines.length === 0) {
            continue
        }

        if (typeSpecifiers.length > 0) {
            rewrittenLines.push(
                `import type { ${typeSpecifiers.join(', ')} } from ${JSON.stringify(sourceSpecifier)};`,
            )
        }
        if (remainingValueSpecifiers.length > 0) {
            rewrittenLines.push(
                `import { ${remainingValueSpecifiers.join(', ')} } from ${JSON.stringify(sourceSpecifier)};`,
            )
        }

        replacements.push({
            start: staticImport.start,
            end: staticImport.end,
            text: rewrittenLines.join('\n'),
        })
    }

    for (const staticExport of parsed.module.staticExports) {
        if (staticExport.entries.length === 0) {
            continue
        }
        const sourceSpecifier = staticExport.entries[0].moduleRequest?.value
        if (
            !sourceSpecifier ||
            !isLucideBarrelSpecifier(sourceSpecifier) ||
            staticExport.entries.some(
                (entry) => entry.moduleRequest?.value !== sourceSpecifier,
            )
        ) {
            continue
        }
        if (
            staticExport.entries.some(
                (entry) =>
                    entry.importName.kind !== 'Name' ||
                    !entry.importName.name ||
                    entry.exportName.kind !== 'Name' ||
                    !entry.exportName.name,
            )
        ) {
            continue
        }
        if (staticExport.entries.every((entry) => entry.isType)) {
            continue
        }

        const rewrittenLines: string[] = []
        const typeSpecifiers: string[] = []
        const remainingValueSpecifiers: string[] = []

        for (const entry of staticExport.entries) {
            const importedName = entry.importName.name!
            const exportedName = entry.exportName.name!
            if (entry.isType) {
                typeSpecifiers.push(
                    formatNamedSpecifier(importedName, exportedName),
                )
                continue
            }

            const target = exportMap.get(importedName)
            if (target) {
                rewrittenLines.push(formatDirectExport(target, exportedName))
            } else {
                remainingValueSpecifiers.push(
                    formatNamedSpecifier(importedName, exportedName),
                )
            }
        }

        if (rewrittenLines.length === 0) {
            continue
        }

        if (typeSpecifiers.length > 0) {
            rewrittenLines.push(
                `export type { ${typeSpecifiers.join(', ')} } from ${JSON.stringify(sourceSpecifier)};`,
            )
        }
        if (remainingValueSpecifiers.length > 0) {
            rewrittenLines.push(
                `export { ${remainingValueSpecifiers.join(', ')} } from ${JSON.stringify(sourceSpecifier)};`,
            )
        }

        replacements.push({
            start: staticExport.start,
            end: staticExport.end,
            text: rewrittenLines.join('\n'),
        })
    }

    if (replacements.length === 0) {
        return null
    }

    let nextCode = code
    for (const replacement of replacements.sort((a, b) => b.start - a.start)) {
        nextCode =
            nextCode.slice(0, replacement.start) +
            replacement.text +
            nextCode.slice(replacement.end)
    }
    return nextCode
}

/**
 * Vite dev (`bundledDev` has tree-shaking disabled) pulls every icon in
 * `lucide-react/dist/esm/icons/index.mjs` (~2.95 MB) whenever any module
 * imports from the `lucide-react` barrel, including template-owned `coss/`
 * files. Rewriting named barrel imports/re-exports to per-icon subpaths keeps
 * dev bundles to only the icons actually imported while leaving production
 * builds untouched.
 */
export function createLucideDirectImportsPlugin(): Plugin {
    return {
        name: 'memex-lucide-direct-imports',
        apply: 'serve',
        transform(code, id) {
            if (id.startsWith('\0') || !code.includes('lucide-react')) {
                return null
            }

            const filePath = id.split('?')[0]
            const normalizedPath = filePath.replace(/\\/g, '/')
            if (
                normalizedPath.includes('/node_modules/lucide-react/') ||
                !SCRIPT_EXTENSIONS.has(extname(filePath).toLowerCase())
            ) {
                return null
            }

            const nextCode = rewriteLucideBarrelReferences(
                filePath,
                code,
                getLucideExportMap(),
            )
            if (nextCode == null) {
                return null
            }

            return {
                code: nextCode,
                map: null,
            }
        },
    }
}
