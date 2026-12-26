import type { Effect } from "effect";
import type { AI_RUNTIME_SOURCE_REGISTRATION_ENVELOPE_VERSION } from "@app/common/features/ai-runtime/types";
import type { Database } from "@app/common/features/core/database/database.types";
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
  listActiveClientsForUser(
    userId: string,
  ): Effect.Effect<McpActiveClient[], unknown>;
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
  execute(payload: unknown): Effect.Effect<Response, unknown>;
}

export type AuthResolution =
  | {
      ok: true;
      userId: string;
      authType: "session" | "oauth" | "apiKey" | "runtime";
      grantedScopes: string[] | null;
      authClaims?: Record<string, unknown> | null;
      clientId?: string;
      resource?: string;
      clientName?: string;
      runtimeExecutionId?: string;
    }
  | {
      ok: false;
      invalidToken: boolean;
      insufficientScope: boolean;
      requiredScope: string | null;
    };

export type McpRequestAuthOperations = {
  /** Accepts only a session that the auth server verifies now. */
  resolveServerVerifiedRequestUser: (params: {
    request: Request;
    deps: FunctionHandlerDeps;
  }) => Promise<AuthResolution>;
};
