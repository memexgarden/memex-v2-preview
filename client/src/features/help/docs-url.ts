const viteEnv = (
    import.meta as ImportMeta & {
        env?: Record<string, string | undefined>
    }
).env

export const API_DOCS_URL =
    viteEnv?.VITE_API_DOCS_URL ?? 'https://docs.memex.garden/'
