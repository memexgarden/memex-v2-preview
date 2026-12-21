const DEBUG_ASK_AI_STORAGE_KEY = '__MEMEX_DEBUG_ASK_AI'

export class AgentChatPreferencesStorage {
    constructor(private readonly storage: typeof chrome.storage.local) {}

    async readDebugAskAIFlag(): Promise<unknown> {
        const result = await this.storage.get(DEBUG_ASK_AI_STORAGE_KEY)
        return result[DEBUG_ASK_AI_STORAGE_KEY] ?? null
    }
}
