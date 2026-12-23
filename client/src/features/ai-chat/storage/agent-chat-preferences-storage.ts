import type { BrowserStorageArea } from "@/features/local-storage/storage/types";

const DEBUG_ASK_AI_STORAGE_KEY = "__MEMEX_DEBUG_ASK_AI";

export class AgentChatPreferencesStorage {
  constructor(private readonly deps: { storage: BrowserStorageArea }) {}

  async readDebugAskAIFlag(): Promise<unknown> {
    const result = await this.deps.storage.get(DEBUG_ASK_AI_STORAGE_KEY);
    return result[DEBUG_ASK_AI_STORAGE_KEY] ?? null;
  }
}
