import type { BuildContext } from './context'

// The key order of both objects is part of the bundle bytes. Keep it.
export function createDefine(ctx: BuildContext) {
    const {
        mode,
        isWebApp,
        isObsidian,
        isLocalDevRuntime,
        isExtensionDevWatch,
        obsidianSidebarBaseUrl,
        webAppOrigin,
        publicOrigin,
        publishableKey,
        sentryDsn,
        releaseVersionConfig,
        migrationEnv,
    } = ctx
    const runtimeNodeEnv = isLocalDevRuntime ? 'development' : mode

    const envObject = {
        NODE_ENV: runtimeNodeEnv,
        ENVIRONMENT_WEB_APP: isWebApp,
        VITE_IS_WEB_APP: isWebApp,
        VITE_IS_OBSIDIAN: isObsidian,
        VITE_IS_LOCAL_WEB_RUNTIME: isLocalDevRuntime,
        VITE_USE_EMULATOR: mode === 'development',
        MODE: mode,
        VITE_OBSIDIAN_SIDEBAR_BASE_URL: obsidianSidebarBaseUrl,
        VITE_MEMEX_WEB_APP_ORIGIN: webAppOrigin,
        VITE_MEMEX_PUBLIC_ORIGIN: publicOrigin,
        VITE_MEMEX_PUBLISHABLE_KEY: publishableKey,
        VITE_MEMEX_RELEASE_VERSION: releaseVersionConfig.version,
        VITE_SENTRY_DSN: sentryDsn,
        ...migrationEnv,
        VITEST: process.env.VITEST || 'false',
        CI: process.env.CI || '',
    }

    return {
        'process.env': JSON.stringify(envObject),
        'process.env.NODE_ENV': JSON.stringify(runtimeNodeEnv),
        // Keep the import.meta.env defines for Vite compatibility
        'import.meta.env.ENVIRONMENT_WEB_APP': isWebApp,
        'import.meta.env.VITE_IS_WEB_APP': isWebApp,
        'import.meta.env.VITE_IS_OBSIDIAN': isObsidian,
        'import.meta.env.VITE_IS_LOCAL_WEB_RUNTIME': isLocalDevRuntime,
        'import.meta.env.VITE_USE_EMULATOR': mode === 'development',
        'import.meta.env.MODE': JSON.stringify(mode),
        'import.meta.env.VITE_OBSIDIAN_SIDEBAR_BASE_URL': JSON.stringify(
            obsidianSidebarBaseUrl,
        ),
        'import.meta.env.VITE_MEMEX_WEB_APP_ORIGIN':
            JSON.stringify(webAppOrigin),
        'import.meta.env.VITEST': JSON.stringify(process.env.VITEST || 'false'),
        'import.meta.env.VITE_MEMEX_PUBLIC_ORIGIN':
            JSON.stringify(publicOrigin),
        'import.meta.env.VITE_MEMEX_PUBLISHABLE_KEY':
            JSON.stringify(publishableKey),
        'import.meta.env.VITE_MEMEX_RELEASE_VERSION': JSON.stringify(
            releaseVersionConfig.version,
        ),
        'import.meta.env.VITE_SENTRY_DSN': JSON.stringify(sentryDsn),
        ...Object.fromEntries(
            Object.entries(migrationEnv).map(([key, value]) => [
                `import.meta.env.${key}`,
                JSON.stringify(value),
            ]),
        ),
        // A local build, whichever backend it talks to.
        'import.meta.env.VITE_IS_LOCAL_EXTENSION_BUILD':
            isLocalDevRuntime || isExtensionDevWatch,
    }
}
