import fs from 'fs'
import path from 'path'
import { fileURLToPath, pathToFileURL } from 'url'

const currentFilePath = fileURLToPath(import.meta.url)
const currentDir = path.dirname(currentFilePath)
const ROOT_DIR = path.resolve(currentDir, '../..')
const FUNCTIONS_DIR = path.join(ROOT_DIR, 'server/functions')
const LIVE_VENDORED_DIR = path.join(FUNCTIONS_DIR, '_shared/vendored')

function isWithinDir(parentDir, childPath) {
    const relativePath = path.relative(parentDir, childPath)
    return (
        relativePath === '' ||
        (!relativePath.startsWith('..') && !path.isAbsolute(relativePath))
    )
}

async function walk(dir, processFile) {
    if (!fs.existsSync(dir)) return
    const files = await fs.promises.readdir(dir, { withFileTypes: true })
    for (const file of files) {
        const fullPath = path.join(dir, file.name)
        if (file.isDirectory()) {
            await walk(fullPath, processFile)
        } else if (
            file.name.endsWith('.ts') ||
            file.name.endsWith('.tsx') ||
            file.name.endsWith('.js') ||
            file.name.endsWith('.mjs')
        ) {
            await processFile(fullPath)
        }
    }
}

function createProcessFile({ vendoredRoot, functionsDir }) {
    const commonVendored = path.join(vendoredRoot, 'common')
    const backendVendored = path.join(vendoredRoot, 'server-src')
    const sharedDir = path.join(functionsDir, '_shared')

    return async function processFile(filePath) {
        let content = await fs.promises.readFile(filePath, 'utf8')
        const dir = path.dirname(filePath)
        const isInVendored = isWithinDir(vendoredRoot, filePath)
        const isInCommonVendored = isWithinDir(commonVendored, filePath)
        const isInBackendVendored = isWithinDir(backendVendored, filePath)
        const isInShared = isWithinDir(sharedDir, filePath) && !isInVendored
        const isFunctionEntry =
            isWithinDir(functionsDir, filePath) && !isInVendored && !isInShared

        // Regex for imports/exports
        const importRegex =
            /(from\s+['"]|import\s+['"]|import\(\s*['"]|export\s+.*\s+from\s+['"])([^'"]+)(['"])/g

        let modified = false

        const maybeRewriteVendoredExistingExtension = ({
            importPath,
            newImportPath,
            fullImportPath,
        }) => {
            if (!isInVendored) {
                return null
            }

            const extensionMap = new Map([
                ['.js', ['.ts', '.tsx']],
                ['.jsx', ['.tsx', '.ts']],
                ['.mjs', ['.mts', '.ts']],
                ['.cjs', ['.cts', '.ts']],
            ])

            const currentExtension = path.extname(importPath)
            const candidateExtensions = extensionMap.get(currentExtension)
            if (!candidateExtensions) {
                return null
            }

            const importPathWithoutExtension = importPath.slice(
                0,
                importPath.length - currentExtension.length,
            )
            const newImportPathWithoutExtension = newImportPath.slice(
                0,
                newImportPath.length - currentExtension.length,
            )
            const fullImportPathWithoutExtension = fullImportPath.slice(
                0,
                fullImportPath.length - currentExtension.length,
            )

            for (const candidateExtension of candidateExtensions) {
                if (
                    fs.existsSync(
                        fullImportPathWithoutExtension + candidateExtension,
                    )
                ) {
                    modified = true
                    return `${importPathWithoutExtension}|${newImportPathWithoutExtension}${candidateExtension}`
                }
            }

            for (const candidateExtension of candidateExtensions) {
                const candidateIndexPath = path.join(
                    fullImportPathWithoutExtension,
                    `index${candidateExtension}`,
                )
                if (fs.existsSync(candidateIndexPath)) {
                    modified = true
                    const separator = newImportPathWithoutExtension.endsWith(
                        '/',
                    )
                        ? ''
                        : '/'
                    return `${importPathWithoutExtension}|${newImportPathWithoutExtension}${separator}index${candidateExtension}`
                }
            }

            return null
        }

        content = content.replace(
            importRegex,
            (match, prefix, importPath, suffix) => {
                let fullImportPath
                let newImportPath = importPath
                let hasExtension = false

                // Check if it already has an extension
                if (
                    importPath.endsWith('.ts') ||
                    importPath.endsWith('.tsx') ||
                    importPath.endsWith('.mts') ||
                    importPath.endsWith('.cts') ||
                    importPath.endsWith('.json') ||
                    importPath.endsWith('.js') ||
                    importPath.endsWith('.mjs') ||
                    importPath.endsWith('.cjs') ||
                    importPath.endsWith('.jsx') ||
                    importPath.endsWith('.css') ||
                    importPath.endsWith('.svg')
                ) {
                    hasExtension = true
                }

                if (
                    importPath.startsWith('./') ||
                    importPath.startsWith('../')
                ) {
                    fullImportPath = path.resolve(dir, importPath)
                } else if (importPath.startsWith('~/')) {
                    // Convert ~/ imports based on file location
                    const relPath = importPath.slice(2)
                    const targetPath = path.resolve(backendVendored, relPath)

                    if (isFunctionEntry) {
                        // Function entry points always reference the live vendored tree.
                        newImportPath = `../_shared/vendored/server-src/${relPath}`
                        modified = true
                    } else if (isInShared) {
                        newImportPath = `./vendored/server-src/${relPath}`
                        modified = true
                    } else if (isInBackendVendored) {
                        const relativePath = path.relative(dir, targetPath)
                        newImportPath = relativePath.startsWith('.')
                            ? relativePath
                            : `./${relativePath}`
                        newImportPath = newImportPath.replace(/\\/g, '/')
                        modified = true
                    } else {
                        newImportPath = importPath
                    }
                    fullImportPath = targetPath
                } else if (importPath.startsWith('@app/common/')) {
                    const relPath = importPath.slice('@app/common/'.length)
                    const targetPath = path.resolve(commonVendored, relPath)

                    if (isFunctionEntry) {
                        newImportPath = `../_shared/vendored/common/${relPath}`
                        modified = true
                    } else if (isInShared) {
                        newImportPath = `./vendored/common/${relPath}`
                        modified = true
                    } else if (isInCommonVendored || isInBackendVendored) {
                        const relativePath = path.relative(dir, targetPath)
                        newImportPath = relativePath.startsWith('.')
                            ? relativePath
                            : `./${relativePath}`
                        newImportPath = newImportPath.replace(/\\/g, '/')
                        modified = true
                    } else {
                        newImportPath = importPath
                    }
                    fullImportPath = targetPath
                } else {
                    // Check if this is an npm package that needs npm: prefix in vendored files
                    const npmPackages = [
                        '@supabase/supabase-js',
                        'tldjs',
                        'linkedom',
                        'htmlparser2',
                        'entities',
                        'zod',
                        'date-fns',
                        'moment-guess',
                        'supermemory',
                        'jsonwebtoken',
                        'assemblyai',
                        'google-auth-library',
                        '@modelcontextprotocol/sdk',
                        'jsonrepair',
                        'uuid',
                        'tinycolor2',
                    ]

                    const isNpmPackage = npmPackages.some(
                        (pkg) =>
                            importPath === pkg ||
                            importPath.startsWith(pkg + '/'),
                    )

                    if (
                        isNpmPackage &&
                        (isInCommonVendored || isInBackendVendored)
                    ) {
                        if (!importPath.startsWith('npm:')) {
                            newImportPath = `npm:${importPath}`
                            modified = true
                            return `${prefix}${newImportPath}${suffix}`
                        }
                    }

                    return match
                }

                if (hasExtension) {
                    const vendoredRewrite =
                        maybeRewriteVendoredExistingExtension({
                            importPath,
                            newImportPath,
                            fullImportPath,
                        })
                    if (vendoredRewrite) {
                        const [, rewrittenImportPath] =
                            vendoredRewrite.split('|')
                        return `${prefix}${rewrittenImportPath}${suffix}`
                    }

                    return `${prefix}${newImportPath}${suffix}`
                }

                const extensions = ['.ts', '.tsx']
                for (const ext of extensions) {
                    if (fs.existsSync(fullImportPath + ext)) {
                        modified = true
                        return `${prefix}${newImportPath}${ext}${suffix}`
                    }
                }

                for (const ext of extensions) {
                    if (
                        fs.existsSync(path.join(fullImportPath, 'index' + ext))
                    ) {
                        modified = true
                        const separator = newImportPath.endsWith('/') ? '' : '/'
                        return `${prefix}${newImportPath}${separator}index${ext}${suffix}`
                    }
                }

                return match
            },
        )

        if (modified) {
            await fs.promises.writeFile(filePath, content, 'utf8')
        }
    }
}

async function fixFunctionEntryPoints(processFile, functionsDir) {
    const functionDirs = await fs.promises.readdir(functionsDir, {
        withFileTypes: true,
    })
    for (const dir of functionDirs) {
        if (dir.isDirectory() && dir.name !== '_shared') {
            const indexPath = path.join(functionsDir, dir.name, 'index.ts')
            if (fs.existsSync(indexPath)) {
                await processFile(indexPath)
            }
        }
    }
    const sharedFiles = ['wrapper.ts', 'services.ts', 'env.ts', 'storage.ts']
    for (const file of sharedFiles) {
        const filePath = path.join(functionsDir, '_shared', file)
        if (fs.existsSync(filePath)) {
            await processFile(filePath)
        }
    }
}

export async function fixVendoredImports({
    vendoredRoot = LIVE_VENDORED_DIR,
    functionsDir = FUNCTIONS_DIR,
} = {}) {
    const processFile = createProcessFile({
        vendoredRoot,
        functionsDir,
    })

    await walk(vendoredRoot, processFile)
    await fixFunctionEntryPoints(processFile, functionsDir)
}

const invokedScriptPath = process.argv[1] ? path.resolve(process.argv[1]) : null
const isDirectExecution =
    invokedScriptPath != null &&
    import.meta.url === pathToFileURL(invokedScriptPath).href

if (isDirectExecution) {
    fixVendoredImports().catch((error) => {
        console.error(error)
        process.exit(1)
    })
}
