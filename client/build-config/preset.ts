import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { resolve } from 'path'
import type { PluginOption, UserConfig } from 'vite'
import { EXTENSION_BUNDLED_FONTS_DIR } from '../touchpoints/extension/scripts/extension-static.mjs'
import { createAliases } from './aliases'
import type { BuildContext } from './context'
import { createDefine } from './define'
import { clientDir, repoRoot } from './paths'
import { createBuildDependencyManifestPlugin } from './plugins/build-dependency-manifest'
import {
    type ChunkUtilitiesMode,
    createChunkUtilitiesPlugins,
} from './plugins/chunk-utilities'
import { createKatexWoff2OnlyCssPlugin } from './plugins/katex'
import { createLucideDirectImportsPlugin } from './plugins/lucide-direct-imports'
import { createReactPlugins } from './plugins/react-babel'
import { createShadowRootStylesPlugin } from './plugins/shadow-root-styles'
import { createSharedPublicFileUrlPlugin } from './plugins/shared-public-files'
import { createTailwindResponsiveLayersPlugin } from './plugins/tailwind-responsive-layers'

// How each BUILD_TARGET ships its Tailwind utilities (see
// `plugins/chunk-utilities.ts`). Every target is listed; an unlisted target
// fails the build.
//
// document: the chunk's utilities are a CSS asset that its page links.
//   web, marketing, comparison, web-app, mobile-saved-page, mobile-sidebar,
//   landingpage, website, auth (touchpoints/web); options (extension page)
// shadow-root: the chunk's utilities are embedded in its code and applied to
//   the shadow roots it renders into (`ui-theme/shadow-root-styles.ts`).
//   content-script-ui, content-script-dev-shell, content-script-ui-dev
//   (extension in-page UI); sidebar-runtime, viewer-content-runtime,
//   save-url-runtime (in-page runtimes); obsidian
// none: no Tailwind UI in the build.
//   content-script (the classic loader), pdf-probe (a button styled inline),
//   background, twitter-main-world, offscreen-latex (extension scripts
//   without styled UI)
const CHUNK_UTILITIES_MODES: Record<string, ChunkUtilitiesMode> = {
    web: 'document',
    marketing: 'document',
    comparison: 'document',
    'web-app': 'document',
    'mobile-saved-page': 'document',
    'mobile-sidebar': 'document',
    landingpage: 'document',
    website: 'document',
    auth: 'document',
    options: 'document',
    'offscreen-latex': 'none',
    'content-script': 'none',
    'content-script-ui': 'shadow-root',
    'content-script-dev-shell': 'shadow-root',
    'content-script-ui-dev': 'shadow-root',
    'pdf-probe': 'none',
    'sidebar-runtime': 'shadow-root',
    'viewer-content-runtime': 'shadow-root',
    'save-url-runtime': 'shadow-root',
    obsidian: 'shadow-root',
    background: 'none',
    'twitter-main-world': 'none',
}

function getChunkUtilitiesMode(ctx: BuildContext): ChunkUtilitiesMode {
    const { target } = ctx
    if (target === undefined) {
        // All extension entries share chunks across pages and content scripts.
        if (ctx.command === 'build') {
            throw new Error(
                'The extension build needs BUILD_TARGET: its chunk utilities are document or shadow-root per entry.',
            )
        }
        return 'document'
    }
    const mode = CHUNK_UTILITIES_MODES[target]
    if (mode === undefined) {
        throw new Error(
            `BUILD_TARGET "${target}" has no chunk utilities mode in build-config/preset.ts.`,
        )
    }
    return mode
}

export interface ClientConfigOptions {
    ctx: BuildContext
    input: Record<string, string>
    // Entry file names by input key; other entries use the web or the plain
    // `[name].js` pattern.
    entryFileNames: Record<string, string>
    format: 'es' | 'iife' | 'cjs'
    preserveEntrySignatures?: 'exports-only' | 'allow-extension'
    manifest?: string
    exports?: 'default'
    external?: string[]
    // Plugin slots, in the order the build needs them.
    pluginsBeforeReact?: PluginOption[]
    pluginsAfterManifest?: PluginOption[]
    pluginsAfterSsl?: PluginOption[]
    server?: UserConfig['server']
}

// The parts every touchpoint config shares. A touchpoint config decides the
// entries, the output format, its own plugins and the post-build step.
export function createClientConfig({
    ctx,
    input,
    entryFileNames,
    format,
    preserveEntrySignatures,
    manifest,
    exports,
    external,
    pluginsBeforeReact = [],
    pluginsAfterManifest = [],
    pluginsAfterSsl = [],
    server,
}: ClientConfigOptions): UserConfig {
    const {
        mode,
        target,
        isWebApp,
        isObsidian,
        isExtensionBuild,
        isSingleTarget,
        isLocalDevRuntime,
        includeObsidianSourceMap,
        outDir,
    } = ctx

    // AI agents navigate the web app by its test ids, so the web app keeps
    // them in production. E2E runs of other touchpoints opt in by env.
    const includeTestIds =
        mode !== 'production' ||
        isWebApp ||
        process.env.MEMEX_INCLUDE_TEST_IDS === 'true'

    const plugins: PluginOption[] = [
        tailwindcss(),
        createTailwindResponsiveLayersPlugin(),
        // After Tailwind and the responsive layers: the dev server's one
        // utilities sheet is appended to their output.
        ...createChunkUtilitiesPlugins({
            mode: getChunkUtilitiesMode(ctx),
            minify: mode === 'production',
        }),
        createSharedPublicFileUrlPlugin(),
        createKatexWoff2OnlyCssPlugin(),
        createShadowRootStylesPlugin(),
        ...pluginsBeforeReact,
        ...createReactPlugins({ includeTestIds }),
        createLucideDirectImportsPlugin(),
        createBuildDependencyManifestPlugin({ rootDir: repoRoot, target }),
        ...pluginsAfterManifest,
    ]

    if (process.env.VITE_DEV_SSL === 'true') {
        plugins.push(basicSsl())
    }
    plugins.push(...pluginsAfterSsl)

    return {
        root: clientDir,
        envDir: clientDir,
        base: '/',
        plugins,
        ...{
            test: {
                // setupWebExtensionTest wipes the shared local database,
                // so app integration-style tests cannot safely run in parallel.
                fileParallelism: false,
            },
        },
        server,
        publicDir: isWebApp ? resolve(clientDir, 'public') : false,
        resolve: {
            alias: createAliases({ isWebApp, isExtensionBuild }),
        },
        define: createDefine(ctx),
        build: {
            outDir,
            manifest:
                manifest ?? process.env.MEMEX_SELF_HOSTED_WEB_BUILD === 'true',
            emptyOutDir:
                isExtensionBuild && isLocalDevRuntime
                    ? false
                    : process.env.NO_CLEAN !== 'true',
            chunkSizeWarningLimit: isSingleTarget ? 4096 : 500,
            sourcemap:
                !isExtensionBuild &&
                (mode === 'development' ||
                    (isObsidian && includeObsidianSourceMap)),
            minify: mode === 'production',
            rollupOptions: {
                preserveEntrySignatures,
                input,
                output: {
                    entryFileNames: (chunkInfo) =>
                        entryFileNames[chunkInfo.name] ??
                        (isWebApp ? 'assets/[name]-[hash].js' : '[name].js'),
                    chunkFileNames: isWebApp
                        ? 'assets/[name]-[hash].js'
                        : '[name].js',
                    assetFileNames: isWebApp
                        ? 'assets/[name]-[hash].[ext]'
                        : ({ names }) =>
                              isExtensionBuild &&
                              /\.(?:woff2?|ttf|otf|eot)$/i.test(names[0] ?? '')
                                  ? `${EXTENSION_BUNDLED_FONTS_DIR}/[name].[ext]`
                                  : '[name].[ext]',
                    format,
                    codeSplitting: isSingleTarget ? false : undefined,
                    exports,
                },
                external,
            },
        },
    }
}
