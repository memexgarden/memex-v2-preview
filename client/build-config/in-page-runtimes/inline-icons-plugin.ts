import type { Plugin } from 'vite'
import { ICON_EXT_PATH_REGISTRY } from '../../src/features/icons/constants'
import { MOBILE_SIDEBAR_SHELL_ICON_KEYS } from '../../src/features/icons/mobile-sidebar-shell-icons'
import { buildInlinedPublicFilesMap } from '../plugins/shared-public-files'

const MOBILE_SIDEBAR_INLINE_ICONS_MODULE_ID =
    'virtual:memex-mobile-sidebar-inline-icons'
const RESOLVED_MOBILE_SIDEBAR_INLINE_ICONS_MODULE_ID = `\0${MOBILE_SIDEBAR_INLINE_ICONS_MODULE_ID}`

// Only the file icons the mobile page helper renders are inlined. The app
// answers no asset requests from the website view, so an icon the page
// helper renders must be on this list.
function getMobileSidebarShellIconAssetPaths(
    sharedIconRegistryAssetPaths: string[],
): string[] {
    const registryAssetPaths = new Set(sharedIconRegistryAssetPaths)
    const shellAssetPaths = new Set<string>()
    for (const icon of MOBILE_SIDEBAR_SHELL_ICON_KEYS) {
        const assetPath = ICON_EXT_PATH_REGISTRY[icon]
        if (!assetPath || !registryAssetPaths.has(assetPath)) {
            throw new Error(
                `Mobile sidebar shell icon "${icon}" has no file in the icon registry`,
            )
        }
        shellAssetPaths.add(assetPath)
    }
    return [...shellAssetPaths]
}

export function createMobileSidebarInlineIconsPlugin({
    isSidebarRuntime,
    sharedPublicFilesSourceDirs,
    sharedIconRegistryAssetPaths,
}: {
    isSidebarRuntime: boolean
    sharedPublicFilesSourceDirs: string[]
    sharedIconRegistryAssetPaths: string[]
}): Plugin {
    return {
        name: 'mobile-sidebar-inline-icons',
        resolveId(id) {
            if (id === MOBILE_SIDEBAR_INLINE_ICONS_MODULE_ID) {
                return RESOLVED_MOBILE_SIDEBAR_INLINE_ICONS_MODULE_ID
            }

            return null
        },
        async load(id) {
            if (id !== RESOLVED_MOBILE_SIDEBAR_INLINE_ICONS_MODULE_ID) {
                return null
            }

            const iconMap = isSidebarRuntime
                ? await buildInlinedPublicFilesMap({
                      sourceDirs: sharedPublicFilesSourceDirs,
                      assetPaths: getMobileSidebarShellIconAssetPaths(
                          sharedIconRegistryAssetPaths,
                      ),
                  })
                : {}

            return `export const MOBILE_SIDEBAR_INLINE_ICONS = ${JSON.stringify(iconMap)};\n`
        },
    }
}
