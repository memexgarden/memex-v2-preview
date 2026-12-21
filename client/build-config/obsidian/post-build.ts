import { copyFile, mkdir, readFile, writeFile } from 'fs/promises'
import { resolve } from 'path'
import { applyReleaseVersionToObsidianManifest } from '../../../scripts/build-tools/release-version.mjs'
import type { BuildContext } from '../context'
import { clientDir } from '../paths'
import { copySharedPublicFilesByPath } from '../plugins/shared-public-files'

export async function getObsidianFontAssetPaths(appDir: string) {
    const sourceText = await readFile(
        resolve(appDir, 'src/features/ui-theme/ui/font-loader.tsx'),
        'utf8',
    )

    return [
        ...new Set(
            [...sourceText.matchAll(/fileName:\s*'([^']+)'/g)].map(
                ([, fileName]) => `/public/files/fonts/${fileName}`,
            ),
        ),
    ]
}

export async function runObsidianPostBuild(
    ctx: BuildContext,
    obsidianFontAssetPaths: string[],
) {
    const { outDir, releaseVersionConfig, sharedPublicFilesSourceDirs } = ctx
    await mkdir(outDir, { recursive: true })

    const obsidianSrcDir = resolve(clientDir, 'touchpoints/obsidian')
    const publicFilesOutDir = resolve(outDir, 'public/files')
    await writeFile(
        resolve(outDir, 'manifest.json'),
        `${JSON.stringify(
            applyReleaseVersionToObsidianManifest(
                JSON.parse(
                    await readFile(
                        resolve(obsidianSrcDir, 'manifest.json'),
                        'utf8',
                    ),
                ),
                releaseVersionConfig,
            ),
            null,
            4,
        )}\n`,
    )
    await copyFile(
        resolve(obsidianSrcDir, 'styles.css'),
        resolve(outDir, 'styles.css'),
    )
    await copySharedPublicFilesByPath({
        sourceDirs: sharedPublicFilesSourceDirs,
        assetPaths: obsidianFontAssetPaths,
        destinationRootDir: publicFilesOutDir,
    })
}
