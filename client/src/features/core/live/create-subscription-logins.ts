import { ChatgptLoginService } from "@/features/auth/services/chatgpt-login-service";
import { ClaudeLoginService } from "@/features/auth/services/claude-login-service";
import { GrokLoginService } from "@/features/auth/services/grok-login-service";
import type { SubscriptionLoginFactories } from "@/features/auth/services/types";

export function createSubscriptionLogins(): SubscriptionLoginFactories {
  return {
    createChatgptLogin: (deps) => new ChatgptLoginService(deps),
    createClaudeLogin: (deps) => new ClaudeLoginService(deps),
    createGrokLogin: (deps) => new GrokLoginService(deps),
  };
}
