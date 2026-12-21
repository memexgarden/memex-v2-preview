// Kept apart from runtime-config.ts so boot-time code can read the global
// without loading zod.
export { MEMEX_RUNTIME_CONFIG_GLOBAL } from './types'

export function getMemexInstanceAuthStorageKey(instance: {
    instanceId: string
    publicOrigin: string
}): string {
    return `memex-auth:${instance.instanceId}:${new URL(instance.publicOrigin).origin}`
}
