import type { YouTubeInjectionLogicDeps } from './youtube-injection-logic'

const FALLBACK_RUNTIME_VERSION = 'test'
export function getCurrentRuntimeVersion(
    webExtension: YouTubeInjectionLogicDeps['services']['webExtension'],
): string {
    const sidebarRuntimeVersion = (
        globalThis as typeof globalThis & {
            __memexSidebarRuntimeConfig?: {
                runtimeVersion?: unknown
            }
        }
    ).__memexSidebarRuntimeConfig?.runtimeVersion

    if (
        typeof sidebarRuntimeVersion === 'string' &&
        sidebarRuntimeVersion.length > 0
    ) {
        return sidebarRuntimeVersion
    }

    try {
        return webExtension.getManifestVersion() ?? FALLBACK_RUNTIME_VERSION
    } catch {
        return FALLBACK_RUNTIME_VERSION
    }
}
