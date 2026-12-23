import { Effect } from "effect";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  captureCodexCredential,
  readClaudeOAuthCredential,
  replaceClaudeOAuthCredential,
  restoreNativeHomeBundle,
} from "../../core/utils/native-home-bundle";
import { InvalidSubscriptionCredentialError } from "../../provider-state/types";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import type {
  ProcessExecutor,
  RuntimeProcessHandle,
} from "../../provider-execution/types";
import type {
  SubscriptionTokenRefreshInput,
  SubscriptionTokenRefreshServiceInterface,
} from "../types";

// Production OAuth token endpoint and first-party client ID of the pinned
// official Claude Code CLI (verified against @anthropic-ai/claude-code).
const CLAUDE_OAUTH_TOKEN_URL = "https://platform.claude.com/v1/oauth/token";
const CLAUDE_OAUTH_CLIENT_ID = "9d1c250a-e61b-44d9-88ed-5944d1962f5e";
const CLAUDE_DEFAULT_OAUTH_SCOPES = [
  "user:profile",
  "user:inference",
  "user:sessions:claude_code",
  "user:mcp_servers",
  "user:file_upload",
] as const;

const CLAUDE_REFRESH_TIMEOUT_MS = 30_000;
const CODEX_REFRESH_TIMEOUT_MS = 30_000;

interface ClaudeTokenErrorPayload {
  error?: unknown;
  error_description?: unknown;
  message?: unknown;
}

interface ClaudeTokenSuccessPayload {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  refresh_token_expires_in?: unknown;
  scope?: unknown;
}

function parseOAuthErrorDetail(rawText: string): {
  code?: string;
  description?: string;
} {
  if (!rawText.trim()) return {};
  try {
    const parsed = JSON.parse(rawText) as ClaudeTokenErrorPayload;
    const nestedError =
      parsed.error &&
      typeof parsed.error === "object" &&
      !Array.isArray(parsed.error)
        ? (parsed.error as Record<string, unknown>)
        : undefined;
    const code =
      typeof parsed.error === "string" && parsed.error.trim()
        ? parsed.error.trim()
        : typeof nestedError?.type === "string" && nestedError.type.trim()
          ? nestedError.type.trim()
          : undefined;
    const description =
      typeof parsed.error_description === "string" &&
      parsed.error_description.trim()
        ? parsed.error_description.trim()
        : typeof nestedError?.message === "string" && nestedError.message.trim()
          ? nestedError.message.trim()
          : typeof parsed.message === "string" && parsed.message.trim()
            ? parsed.message.trim()
            : undefined;
    return { code, description };
  } catch {
    return { description: rawText.trim().slice(0, 300) };
  }
}

function applyClaudeTokenPayload(
  serialized: string,
  current: ReturnType<typeof readClaudeOAuthCredential>,
  payload: ClaudeTokenSuccessPayload,
): string {
  const accessToken =
    typeof payload.access_token === "string" ? payload.access_token.trim() : "";
  const expiresIn =
    typeof payload.expires_in === "number" &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
      ? payload.expires_in
      : NaN;
  if (!accessToken || !Number.isFinite(expiresIn)) {
    throw new InvalidSubscriptionCredentialError(
      "Claude OAuth token refresh returned an invalid credential payload",
    );
  }
  const refreshToken =
    typeof payload.refresh_token === "string" && payload.refresh_token.trim()
      ? payload.refresh_token.trim()
      : current.refreshToken;
  const now = Date.now();
  const expiresAt = now + Math.floor(expiresIn * 1_000);
  const refreshTokenExpiresAt =
    typeof payload.refresh_token_expires_in === "number" &&
    Number.isFinite(payload.refresh_token_expires_in) &&
    payload.refresh_token_expires_in > 0
      ? now + Math.floor(payload.refresh_token_expires_in * 1_000)
      : undefined;
  const grantedScopes =
    typeof payload.scope === "string" && payload.scope.trim()
      ? payload.scope.trim().split(/\s+/)
      : undefined;

  return replaceClaudeOAuthCredential(serialized, {
    accessToken,
    refreshToken,
    expiresAt,
    ...(refreshTokenExpiresAt !== undefined ? { refreshTokenExpiresAt } : {}),
    ...(grantedScopes ? { scopes: grantedScopes } : {}),
  });
}

/**
 * Dedicated OAuth refresh step executed before spawning a provider CLI.
 *
 * - Claude uses Anthropic's RFC 6749 refresh_token endpoint directly (matching
 *   the pinned Claude CLI) because `claude auth status` only inspects local
 *   state and CLI-driven refresh otherwise requires running an LLM turn.
 * - Codex uses the pinned `codex app-server` JSON-RPC `account/read` with
 *   `{ refreshToken: true }` in a disposable home, which performs token
 *   refresh natively without running an LLM turn.
 */
export class SubscriptionTokenRefreshService implements SubscriptionTokenRefreshServiceInterface {
  constructor(
    private readonly deps: {
      processes?: ProcessExecutor;
      codexCommand?: string;
      fetch?: typeof globalThis.fetch;
      claudeTokenUrl?: string;
    },
  ) {}

  refresh(
    params: SubscriptionTokenRefreshInput,
  ): Effect.Effect<string, unknown> {
    if (params.provider === "claude") {
      return this.refreshClaude(params.credential, params.signal);
    }
    if (params.provider === "codex") {
      return this.refreshCodex(params.credential, params.signal);
    }
    return Effect.fail(
      new Error(
        `${params.provider} does not support pre-run OAuth token refresh`,
      ),
    );
  }

  private refreshClaude(
    serialized: string,
    signal?: AbortSignal,
  ): Effect.Effect<string, unknown> {
    const fetchFn = this.deps.fetch ?? globalThis.fetch;
    const tokenUrl = this.deps.claudeTokenUrl ?? CLAUDE_OAUTH_TOKEN_URL;
    return Effect.gen(function* () {
      const current = yield* Effect.try({
        try: () => readClaudeOAuthCredential(serialized),
        catch: (error) => error,
      });
      const scopes =
        current.scopes && current.scopes.length > 0
          ? current.scopes
          : [...CLAUDE_DEFAULT_OAUTH_SCOPES];
      const response = yield* Effect.tryPromise({
        try: (interrupted) =>
          fetchFn(tokenUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({
              grant_type: "refresh_token",
              refresh_token: current.refreshToken,
              client_id: current.clientId ?? CLAUDE_OAUTH_CLIENT_ID,
              scope: scopes.join(" "),
            }),
            signal: AbortSignal.any([
              interrupted,
              AbortSignal.timeout(CLAUDE_REFRESH_TIMEOUT_MS),
              ...(signal ? [signal] : []),
            ]),
            redirect: "error",
          }),
        catch: (error) => error,
      });

      if (!response.ok) {
        const rawText = yield* Effect.tryPromise(() => response.text()).pipe(
          Effect.orElseSucceed(() => ""),
        );
        const { code, description } = parseOAuthErrorDetail(rawText);
        const suffix = [code, description].filter(Boolean).join(" - ");
        return yield* Effect.fail(
          new Error(
            `Claude OAuth token refresh failed (HTTP ${response.status}${suffix ? `: ${suffix}` : ""})`,
          ),
        );
      }

      const payload = yield* Effect.tryPromise({
        try: () => response.json() as Promise<ClaudeTokenSuccessPayload>,
        catch: (error) => error,
      });
      return yield* Effect.try({
        try: () => applyClaudeTokenPayload(serialized, current, payload),
        catch: (error) => error,
      });
    });
  }

  private refreshCodex(
    serialized: string,
    signal?: AbortSignal,
  ): Effect.Effect<string, unknown> {
    const { processes, codexCommand } = this.deps;
    if (!processes || !codexCommand) {
      return Effect.fail(
        new Error(
          "Codex pre-run OAuth refresh requires a configured Codex process executor",
        ),
      );
    }
    return Effect.acquireUseRelease(
      Effect.tryPromise({
        try: () => mkdtemp(join(tmpdir(), "memex-codex-refresh-")),
        catch: (error) => error,
      }),
      (nativeHome) => {
        const processSignal = AbortSignal.any([
          AbortSignal.timeout(CODEX_REFRESH_TIMEOUT_MS),
          ...(signal ? [signal] : []),
        ]);
        const refreshInProcess = Effect.acquireUseRelease(
          Effect.tryPromise({
            try: () =>
              processes.start({
                command: codexCommand,
                args: ["app-server", "-c", 'cli_auth_credentials_store="file"'],
                cwd: nativeHome,
                env: {
                  HOME: nativeHome,
                  CODEX_HOME: nativeHome,
                },
                signal: processSignal,
                initialMessages: [
                  {
                    jsonrpc: "2.0",
                    id: "refresh-initialize",
                    method: "initialize",
                    params: {
                      clientInfo: {
                        name: "memex-provider-runtime",
                        version: "0.0.1",
                      },
                    },
                  },
                ],
              }),
            catch: (error) => error,
          }),
          (handle) =>
            Effect.tryPromise({
              try: () => this.readCodexRefresh(handle),
              catch: (error) => error,
            }).pipe(
              Effect.andThen(
                Effect.try({
                  try: () => processSignal.throwIfAborted(),
                  catch: (error) => error,
                }),
              ),
            ),
          (handle) =>
            Effect.promise(() => {
              handle.cancel();
              // A failed exit must not replace the refresh result.
              return handle.wait().then(
                () => undefined,
                () => undefined,
              );
            }),
        );
        return Effect.tryPromise({
          try: () => restoreNativeHomeBundle(serialized, nativeHome),
          catch: (error) => error,
        }).pipe(
          Effect.andThen(refreshInProcess),
          Effect.andThen(captureCodexCredential(serialized, nativeHome)),
        );
      },
      (nativeHome) =>
        Effect.tryPromise({
          try: () => rm(nativeHome, { recursive: true, force: true }),
          catch: (error) => error,
        }),
    );
  }

  private async readCodexRefresh(handle: RuntimeProcessHandle): Promise<void> {
    let stderr = "";
    let expectedId = "refresh-initialize";
    for await (const output of handle.output) {
      if (output.channel === "stderr") {
        stderr = `${stderr}\n${output.line}`.slice(-8000);
        continue;
      }
      let frame;
      try {
        frame = JSON.parse(output.line);
      } catch {
        continue;
      }
      if (!frame || frame.id !== expectedId) continue;
      if (frame.error) {
        const message =
          typeof frame.error.message === "string" ? frame.error.message : "";
        throw new Error(
          subscriptionAuthenticationFailure(message, stderr) ??
            (message || "Codex OAuth token refresh failed"),
        );
      }
      if (!frame.result || typeof frame.result !== "object") {
        throw new Error("Codex returned an invalid refresh response");
      }
      if (expectedId === "refresh-initialize") {
        handle.write({ jsonrpc: "2.0", method: "initialized" });
        expectedId = "refresh-account";
        handle.write({
          jsonrpc: "2.0",
          id: expectedId,
          method: "account/read",
          params: { refreshToken: true },
        });
      } else {
        if (frame.result.account?.type !== "chatgpt") {
          throw new Error("Codex connection requires authentication");
        }
        return;
      }
    }
    throw new Error(
      subscriptionAuthenticationFailure("", stderr) ??
        "Codex OAuth token refresh ended without a provider response",
    );
  }
}
