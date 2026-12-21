import { copyFile, mkdir, readFile, realpath, stat } from 'fs/promises'
import { dirname, extname, resolve } from 'path'
import type { Plugin } from 'vite'
import { isPathInside } from '../dev/watch-dependency-filter.mjs'
import { isMissingFileError } from '../fs-errors'
import { clientDir } from '../paths'

const SHARED_PUBLIC_FILE_IMPORT_PREFIX = '@/files/'
const SHARED_PUBLIC_FILE_VIRTUAL_PREFIX = '\0memex:shared-public-file:'
const SHARED_PUBLIC_FILES_DIR = resolve(clientDir, 'src/files')
const SHARED_PUBLIC_FILES_DIR_PREFIX = `${SHARED_PUBLIC_FILES_DIR}/`

export async function resolveSharedPublicFilePath(
    sourceDirs: string[],
    relativePath: string,
) {
    for (const sourceDir of [...sourceDirs].reverse()) {
        const filePath = resolve(sourceDir, relativePath)
        if (!isPathInside(sourceDir, filePath)) continue

        try {
            const root = await realpath(sourceDir)
            const file = await realpath(filePath)
            if (isPathInside(root, file) && (await stat(file)).isFile()) {
                return file
            }
        } catch (error) {
            if (!isMissingFileError(error)) {
                throw error
            }
        }
    }

    return null
}

function getPublicFilesAssetPaths(sourceText: string) {
    return [...new Set(sourceText.match(/\/public\/files\/[^'"`\s]+/g) ?? [])]
}

export async function getSharedIconRegistryAssetPaths(appDir: string) {
    const sourceText = await readFile(
        resolve(appDir, 'src/features/icons/constants.ts'),
        'utf8',
    )

    return getPublicFilesAssetPaths(sourceText).filter(
        (path) =>
            path.startsWith('/public/files/icons/') ||
            path.startsWith('/public/files/images/'),
    )
}

export async function buildInlinedPublicFilesMap({
    sourceDirs,
    assetPaths,
}: {
    sourceDirs: string[]
    assetPaths: string[]
}) {
    const mimeTypes: Record<string, string> = {
        '.svg': 'image/svg+xml',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.jpeg': 'image/jpeg',
        '.gif': 'image/gif',
        '.webp': 'image/webp',
    }
    const assetMap: Record<string, string> = {}

    for (const assetPath of assetPaths) {
        const mimeType = mimeTypes[extname(assetPath)]
        if (!mimeType) {
            console.warn(
                `[Vite] Skipping unsupported inlined asset type for ${assetPath}`,
            )
            continue
        }

        const sourcePath = await resolveSharedPublicFilePath(
            sourceDirs,
            assetPath.slice('/public/files/'.length),
        )
        if (!sourcePath) {
            continue
        }

        const content = await readFile(sourcePath)
        assetMap[assetPath] =
            `data:${mimeType};base64,${content.toString('base64')}`
    }

    return assetMap
}

export async function copySharedPublicFilesByPath({
    sourceDirs,
    assetPaths,
    destinationRootDir,
}: {
    sourceDirs: string[]
    assetPaths: string[]
    destinationRootDir: string
}) {
    for (const assetPath of assetPaths) {
        const relativePath = assetPath.slice('/public/files/'.length)
        const sourcePath = await resolveSharedPublicFilePath(
            sourceDirs,
            relativePath,
        )
        if (!sourcePath) {
            throw new Error(`Unable to resolve shared asset: ${assetPath}`)
        }

        const destinationPath = resolve(destinationRootDir, relativePath)
        await mkdir(dirname(destinationPath), { recursive: true })
        await copyFile(sourcePath, destinationPath)
    }
}

function getSharedPublicFileRelativePath(source: string) {
    const normalizedSource = source.replace(/\?import$/, '')
    const sourcePrefix = [
        SHARED_PUBLIC_FILE_IMPORT_PREFIX,
        SHARED_PUBLIC_FILES_DIR_PREFIX,
    ].find((prefix) => normalizedSource.startsWith(prefix))
    if (sourcePrefix == null || normalizedSource.includes('?')) {
        return null
    }

    const relativePath = normalizedSource.slice(sourcePrefix.length)
    return /^(icons|fonts)\/[^/]+$/.test(relativePath) ? relativePath : null
}

export function createSharedPublicFileUrlPlugin(): Plugin {
    const createPublicFileUrlModule = (relativePath: string) =>
        `export default ${JSON.stringify(`/public/files/${relativePath}`)}`

    return {
        name: 'shared-public-file-urls',
        enforce: 'pre',
        resolveId(source) {
            const relativePath = getSharedPublicFileRelativePath(source)
            return relativePath == null
                ? null
                : `${SHARED_PUBLIC_FILE_VIRTUAL_PREFIX}${relativePath}`
        },
        load(id) {
            if (id.startsWith(SHARED_PUBLIC_FILE_VIRTUAL_PREFIX)) {
                return createPublicFileUrlModule(
                    id.slice(SHARED_PUBLIC_FILE_VIRTUAL_PREFIX.length),
                )
            }

            const relativePath = getSharedPublicFileRelativePath(id)
            return relativePath == null
                ? null
                : createPublicFileUrlModule(relativePath)
        },
    }
}
