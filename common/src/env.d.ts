interface ImportMeta {
    readonly env: ImportMetaEnv
}

interface ImportMetaEnv {
    readonly MODE: string
    readonly VITE_USE_EMULATOR: boolean
    readonly VITE_IS_LOCAL_WEB_RUNTIME?: boolean
    readonly VITE_IS_LOCAL_EXTENSION_BUILD?: boolean
    readonly [key: string]: any
}
