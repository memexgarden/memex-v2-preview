import { Effect } from "effect";

const DEBUG_ASK_AI_STORAGE_KEY = "__MEMEX_DEBUG_ASK_AI";

export class AgentChatPreferencesStorage {
  constructor(
    private readonly deps: {
      storage: { get(key: string): Promise<Record<string, unknown>> };
    },
  ) {}

  readDebugAskAIFlag(): Effect.Effect<unknown> {
    return Effect.gen({ self: this }, function* () {
      const result = yield* Effect.promise(() =>
        this.deps.storage.get(DEBUG_ASK_AI_STORAGE_KEY),
      );
      return result[DEBUG_ASK_AI_STORAGE_KEY] ?? null;
    });
  }
}
