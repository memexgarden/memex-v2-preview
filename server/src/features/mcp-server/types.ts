import type { AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION } from "@app/common/features/ai-runtime/sources";
import type { Database } from "@app/common/storage/database.types";
import type { FunctionHandlerDeps } from "../core/handlers/types";

export type McpOAuthAgentKind = "codex" | "claude" | "grok" | "other";
export type McpOAuthClientSource =
  | "memex_codex_plugin"
  | "memex_claude_plugin"
  | "memex_grok_plugin"
  | "other_mcp_client";

export type McpActiveClient = Pick<
  Database["public"]["Tables"]["mcp_oauth_clients"]["Row"],
  "client_name" | "redirect_uris" | "metadata"
>;

export interface McpActiveClientStorage {
  listActiveClientsForUser(userId: string): Promise<McpActiveClient[]>;
}

/** What one MCP request may do, and as whom. */
export type McpRuntimeContext = {
  userDeps: FunctionHandlerDeps;
  grantedScopes?: readonly string[];
  enforceScopes: boolean;
  authType?: "session" | "oauth" | "apiKey" | "runtime";
  oauthClientId?: string;
  runtimeExecutionId?: string;
  sourceProtocolVersion?: typeof AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION;
};

export interface McpServerLogicInterface {
  execute(payload: unknown): Promise<Response>;
}
