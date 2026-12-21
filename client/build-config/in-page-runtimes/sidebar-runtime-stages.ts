// The mobile app injects the sidebar runtime in two stages. `core` boots the
// runtime and paints the page chrome; `drawer` adds the full in-page UI. Both
// come from one build: the core is its entry and loads the drawer as a lazy
// chunk, so the drawer reuses every module the core already holds.
export const SIDEBAR_RUNTIME_STAGES = ['core', 'drawer'] as const

export type SidebarRuntimeStage = (typeof SIDEBAR_RUNTIME_STAGES)[number]

export const SIDEBAR_RUNTIME_STAGE_BUNDLE_FILE_NAMES: Record<
    SidebarRuntimeStage,
    string
> = {
    core: 'sidebar-runtime-core.js',
    drawer: 'sidebar-runtime-drawer.js',
}

// The build stages every chunk except the core entry here. The post-build
// step adds the core entry's static dependencies to the core script and
// publishes the other chunks under `/sidebar-runtime/chunks/`.
export const SIDEBAR_RUNTIME_DRAWER_CHUNK_DIR = 'sidebar-runtime-chunks'

// The post-build step reads this chunk graph from the staging directory.
// Production builds remove the directory after publication. Watch builds keep it.
export const SIDEBAR_RUNTIME_DRAWER_META_FILE_NAME =
    'sidebar-runtime-drawer-meta.json'

// The build writes into this staging folder inside the web dist. A production
// build deletes it once the stages are published.
export const SIDEBAR_RUNTIME_STAGING_DIR_NAME = '.sidebar-runtime-stages'

// The name the build meta gives the drawer module's chunk.
export const SIDEBAR_RUNTIME_DRAWER_CHUNK_NAME = 'drawer'

// The export of the core entry that the core script calls each time the app
// injects it (`touchpoints/in-page-runtimes/sidebar-runtime/core.tsx`).
export const SIDEBAR_RUNTIME_CORE_ENTRY_MAIN_EXPORT = 'main'

// Modules a registry can provide to a build that leaves them external. The
// sidebar runtime builds as one graph and leaves none external, so its core
// registers none of them. Keep in step with
// `SIDEBAR_RUNTIME_SHARED_MODULE_IDS` in
// `touchpoints/in-page-runtimes/sidebar-runtime/chunk-loader.ts`.
export const SIDEBAR_RUNTIME_SHARED_MODULE_IDS = [
    'react',
    'react-dom',
    'react-dom/client',
    'react/jsx-runtime',
    'react/jsx-dev-runtime',
] as const

// The global the core script installs (`chunk-loader.ts`) and every chunk
// registers with.
export const SIDEBAR_RUNTIME_CHUNK_REGISTRY_GLOBAL = '__memexSidebarChunks'

export interface SidebarRuntimeDrawerBuildMeta {
    entryChunkId: string
    /** Each chunk's direct static chunk imports; shared modules excluded. */
    staticGraph: Record<string, string[]>
    /** Every chunk the build emitted, the entry included. */
    chunks: string[]
    /** The chunk of each module named in the plugin's `namedChunks`. */
    namedChunkIds?: Record<string, string>
}
