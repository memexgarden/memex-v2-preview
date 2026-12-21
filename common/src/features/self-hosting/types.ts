export const MEMEX_PUBLIC_ENDPOINT_PATHS = {
    dashboard: '/dashboard',
    auth: '/auth',
    api: '/api',
    functions: '/api/v1/functions',
    authApi: '/api/v1/auth',
    rest: '/api/v1/rest',
    realtime: '/api/v1/realtime',
    storage: '/api/v1/storage',
    media: '/media',
    discovery: '/.well-known/mem',
} as const

export const STORAGE_PUBLIC_OBJECT_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.storage}/object/public`
export const STORAGE_PUBLIC_IMAGE_RENDER_PATH = `${MEMEX_PUBLIC_ENDPOINT_PATHS.storage}/render/image/public`

export const MEMEX_RUNTIME_CONFIG_GLOBAL = '__memexRuntimeConfig' as const

export type { GlobalWithMemexWebRuntimeConfig } from './runtime-config'

export interface NativeHostInstance {
    /** The deployment the shell ships with; `origin: null` in a select request returns here. */
    defaultOrigin: string
    /** The self-hosted origin the person chose, or null while on the default deployment. */
    selectedOrigin: string | null
}
