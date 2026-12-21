import { resolve } from 'path'
import type { Alias } from 'vite'
import { clientDir } from './paths'

// The order of the entries decides which alias wins. Keep it.
export function createAliases({
    isExtensionBuild,
}: {
    isWebApp?: boolean
    isExtensionBuild: boolean
}) {
    const latexRendererAlias = isExtensionBuild
        ? resolve(clientDir, 'src/utils/latex-renderer/extension-offscreen.ts')
        : resolve(clientDir, 'src/utils/latex-renderer/dynamic.ts')
    const alias: Alias[] = [
        {
            find: /^@\/utils\/latex-renderer$/,
            replacement: latexRendererAlias,
        },
        { find: '@', replacement: resolve(clientDir, 'src') },
        {
            find: '@app/common',
            replacement: resolve(clientDir, '../common/src'),
        },
    ]

    // MEMEX_DISABLE_SENTRY=1: test builds (e2e namespaces, the extension
    // harness) never report to Memex's real Sentry.
    if (process.env.MEMEX_DISABLE_SENTRY === '1') {
        alias.push({
            find: '@sentry/browser',
            replacement: resolve(clientDir, 'build-config/disabled-sentry.ts'),
        })
    }

    if (isExtensionBuild) {
        alias.push({
            find: '@tiptap/extension-mathematics',
            replacement: resolve(
                clientDir,
                'src/features/editor/extensions/offscreen-mathematics-extension.ts',
            ),
        })
    }

    return alias
}
