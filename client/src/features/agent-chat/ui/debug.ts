export function isAskAIGlobalDebugOverrideEnabled(): boolean {
    return (
        (
            globalThis as typeof globalThis & {
                __MEMEX_DEBUG_ASK_AI?: boolean
            }
        ).__MEMEX_DEBUG_ASK_AI === true
    )
}
