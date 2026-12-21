import { mkdir, stat, writeFile } from 'fs/promises'
import { resolve } from 'path'
import type { Plugin } from 'vite'
import { publishExtensionDevTargetOutput } from '../../touchpoints/extension/scripts/extension-dev-build-output.mjs'
import { syncExtensionStaticFiles } from '../../touchpoints/extension/scripts/extension-static.mjs'
import {
    CONTENT_SCRIPT_HOT_UI_STYLE_FILE,
    CONTENT_SCRIPT_HOT_UI_VERSION_FILE,
} from '../constants'
import type { BuildContext } from '../context'
import { isMissingFileError } from '../fs-errors'
import { clientDir } from '../paths'

function escapeNonAsciiJavaScript(sourceText: string) {
    return sourceText.replace(/[^\x00-\x7F]/g, (character) => {
        let escapedCharacter = ''

        for (let index = 0; index < character.length; index += 1) {
            escapedCharacter += `\\u${character
                .charCodeAt(index)
                .toString(16)
                .padStart(4, '0')}`
        }

        return escapedCharacter
    })
}

export function createEscapeNonAsciiJavaScriptPlugin(): Plugin {
    return {
        name: 'escape-extension-non-ascii-js',
        generateBundle(_options, bundle) {
            // Chrome can read watched extension files while Vite is rewriting
            // them. ASCII-only chunks avoid transient invalid UTF-8 reads.
            for (const chunk of Object.values(bundle)) {
                if (chunk.type === 'chunk') {
                    chunk.code = escapeNonAsciiJavaScript(chunk.code)
                }
            }
        },
    }
}

export async function runExtensionPostBuild(ctx: BuildContext) {
    const {
        mode,
        target,
        outDir,
        isHotUiDevTarget,
        isLocalDevRuntime,
        isExtensionDevWatch,
    } = ctx
    await mkdir(outDir, { recursive: true })

    if (isHotUiDevTarget) {
        const hotUiStylePath = resolve(outDir, CONTENT_SCRIPT_HOT_UI_STYLE_FILE)
        try {
            await stat(hotUiStylePath)
        } catch (error) {
            if (!isMissingFileError(error)) {
                throw error
            }
            await writeFile(hotUiStylePath, '')
        }

        await writeFile(
            resolve(outDir, CONTENT_SCRIPT_HOT_UI_VERSION_FILE),
            JSON.stringify(
                {
                    version: `${Date.now().toString()}-${Math.random().toString(36).slice(2, 8)}`,
                },
                null,
                4,
            ),
        )
    }

    if (isLocalDevRuntime) {
        if (target === 'background' || !target) {
            await syncExtensionStaticFiles({
                appDir: clientDir,
                mode,
                outDir,
                includeDevHotUiResources: true,
                writeStaticSyncToken: false,
                useDevManifest: isExtensionDevWatch || mode !== 'production',
            })
        }
    } else if (target === 'background' || !target) {
        await syncExtensionStaticFiles({
            appDir: clientDir,
            mode,
            outDir,
            includeDevHotUiResources:
                isExtensionDevWatch || mode !== 'production',
        })
    }

    // A dev watch build writes to its target's staging folder; copy it into
    // the loaded extension after every build.
    if (isExtensionDevWatch && target) {
        await publishExtensionDevTargetOutput({
            appDir: clientDir,
            targetOutDir: outDir,
        })
    }
}
