import { Effect } from "effect";
import { subscriptionAuthenticationFailure } from "../../core/utils/subscription-auth-failure";
import { MuseHost, museCommandId } from "../../core/utils/muse-host";
import { getRecord, getString } from "../../core/utils/record-fields";
import { runRuntimeEffect } from "../../core/utils/runtime-scope";
import { readProcessOutput } from "../../provider-models/utils/model-discovery-process";

import type {
  SubscriptionConnectionValidationServiceInterface,
  SubscriptionValidationInput,
} from "./types";
import type {
  ProcessExecutor,
  ProcessLaunchSpec,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

const VALIDATION_TIMEOUT_MS = 45_000;

interface NativeSubscriptionValidationServiceDeps {
  processes: ProcessExecutor;
  commands: {
    codex: string;
    claude: string;
    muse: string;
  };
}

export class NativeSubscriptionValidationService implements SubscriptionConnectionValidationServiceInterface {
  constructor(private readonly deps: NativeSubscriptionValidationServiceDeps) {}

  validate(params: SubscriptionValidationInput): Promise<void> {
    return runRuntimeEffect(this.validateEffect(params));
  }

  private validateEffect(
    params: SubscriptionValidationInput,
  ): Effect.Effect<void, unknown> {
    const { nativeHome, provider, signal } = params;
    if (!nativeHome)
      return Effect.fail(
        new Error("Subscription validation requires the credential owner"),
      );
    if (provider === "muse") {
      return this.validateMuse(nativeHome, signal).pipe(
        // The abort ends the process, so its own error hides the reason.
        Effect.mapError((error) => (signal?.aborted ? signal.reason : error)),
      );
    }
    if (provider === "codex") {
      return this.runCommand(
        {
          command: this.deps.commands.codex,
          args: ["app-server", "-c", 'cli_auth_credentials_store="file"'],
          cwd: nativeHome,
          env: {
            HOME: nativeHome,
            CODEX_HOME: nativeHome,
          },
          signal,
          initialMessages: [
            {
              jsonrpc: "2.0",
              id: "validate-initialize",
              method: "initialize",
              params: {
                clientInfo: {
                  name: "memex-provider-runtime",
                  version: "0.0.1",
                },
              },
            },
          ],
        },
        (handle) => this.readCodexValidation(handle),
      );
    }
    if (provider === "claude") {
      // `auth status` only inspects local state. A tool-free native request
      // exercises the CLI's real authentication and refresh path.
      return this.runCommand(
        {
          command: this.deps.commands.claude,
          args: [
            "--print",
            "--verbose",
            "--output-format",
            "stream-json",
            "--max-turns",
            "1",
            "--tools",
            "",
            "--no-session-persistence",
            "--strict-mcp-config",
            "--mcp-config",
            '{"mcpServers":{}}',
            "--disable-slash-commands",
            "--setting-sources",
            "",
            "--system-prompt",
            "Reply with OK.",
            "Reply with OK.",
          ],
          cwd: nativeHome,
          env: {
            HOME: nativeHome,
            CLAUDE_CONFIG_DIR: nativeHome,
            CLAUDE_CODE_NO_AUTO_UPDATE: "1",
          },
          signal,
        },
        (handle) => this.readClaudeValidation(handle),
      );
    }
    return Effect.fail(
      new Error("Unsupported native subscription validation provider"),
    );
  }

  private runCommand(
    spec: ProcessLaunchSpec,
    read: (handle: RuntimeProcessHandle) => Effect.Effect<void, unknown>,
  ): Effect.Effect<void, unknown> {
    return Effect.suspend(() => {
      const signal = AbortSignal.any([
        AbortSignal.timeout(VALIDATION_TIMEOUT_MS),
        ...(spec.signal ? [spec.signal] : []),
      ]);
      return Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => this.deps.processes.start({ ...spec, signal }),
          catch: (error) => error,
        }),
        (handle) =>
          read(handle).pipe(
            Effect.andThen(
              Effect.suspend(() =>
                signal.aborted ? Effect.fail(signal.reason) : Effect.void,
              ),
            ),
          ),
        (handle) =>
          Effect.promise(() => {
            handle.cancel();
            // A failed exit must not replace the validation result.
            return handle.wait().then(
              () => undefined,
              () => undefined,
            );
          }),
      );
    });
  }

  private validateMuse(
    nativeHome: string,
    signal: AbortSignal | undefined,
  ): Effect.Effect<void, unknown> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const host = yield* MuseHost.open({
          processes: this.deps.processes,
          command: this.deps.commands.muse,
          nativeHome,
          signal,
          readOnly: true,
        });
        const account = yield* host.request("account/read");
        if (account.state !== "accountLogin")
          return yield* Effect.fail(
            new Error("Muse connection requires authentication"),
          );
        // Exercise native authentication and refresh with a minimal real turn.
        const session = yield* host.request("session/start", {
          commandId: museCommandId(),
          workspaceRoot: nativeHome,
          providerId: "meta",
          approvalMode: "denyUnmatched",
        });
        const sessionId = getString(getRecord(session.session), "sessionId");
        if (!sessionId)
          return yield* Effect.fail(
            new Error("Muse validation did not create a session"),
          );
        const completed = yield* host.listen("turn/completed", {
          timeoutMs: 60_000,
          timeoutMessage: "Muse validation timed out",
        });
        yield* host.request("turn/start", {
          commandId: museCommandId(),
          sessionId,
          input: [
            {
              type: "text",
              text: "Reply with OK. Do not use any tools.",
            },
          ],
        });
        const result = yield* completed;
        if (result.terminal === "completed") return;
        const error = getRecord(result.error);
        return yield* Effect.fail(
          new Error(
            error.kind === "authRequired"
              ? "Muse connection requires authentication"
              : (getString(error, "message") ??
                  "Muse subscription validation failed"),
          ),
        );
      }),
    );
  }

  private readCodexValidation(
    handle: RuntimeProcessHandle,
  ): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
      let stderr = "";
      let expectedId = "validate-initialize";
      const verified = yield* readProcessOutput(handle, (output) => {
        if (output.channel === "stderr") {
          stderr = `${stderr}\n${output.line}`.slice(-8000);
          return undefined;
        }
        let frame;
        try {
          frame = JSON.parse(output.line);
        } catch {
          return undefined;
        }
        if (!frame || frame.id !== expectedId) return undefined;
        if (frame.error) {
          throw new Error(
            subscriptionAuthenticationFailure(
              typeof frame.error.message === "string"
                ? frame.error.message
                : "",
              stderr,
            ) ??
              "Codex could not verify the connection with the provider. Try again shortly.",
          );
        }
        if (!frame.result || typeof frame.result !== "object")
          throw new Error("Codex returned an invalid validation response");
        if (expectedId === "validate-initialize") {
          handle.write({ jsonrpc: "2.0", method: "initialized" });
          expectedId = "validate-account";
          handle.write({
            jsonrpc: "2.0",
            id: expectedId,
            method: "account/read",
            params: { refreshToken: true },
          });
        } else if (expectedId === "validate-account") {
          if (frame.result.account?.type !== "chatgpt")
            throw new Error("Codex connection requires authentication");
          expectedId = "validate-live-account";
          // This method fetches live account usage; model/list may be cached.
          handle.write({
            jsonrpc: "2.0",
            id: expectedId,
            method: "account/rateLimits/read",
            params: { excludeResetCreditDetails: true },
          });
        } else {
          if (
            !frame.result.rateLimits ||
            typeof frame.result.rateLimits !== "object"
          )
            throw new Error("Codex returned an invalid live account response");
          return true;
        }
        return undefined;
      });
      if (verified) return;
      return yield* Effect.fail(
        new Error(
          subscriptionAuthenticationFailure("", stderr) ??
            "Codex connection validation ended without a provider response",
        ),
      );
    });
  }

  private readClaudeValidation(
    handle: RuntimeProcessHandle,
  ): Effect.Effect<void, unknown> {
    return Effect.gen(function* () {
      let stderr = "";
      let result:
        | {
            is_error?: boolean;
            subtype?: string;
            errors?: unknown[];
            result?: unknown;
            error?: unknown;
          }
        | undefined;
      yield* readProcessOutput(handle, (output) => {
        if (output.channel === "stderr") {
          stderr = `${stderr}\n${output.line}`.slice(-8000);
          return undefined;
        }
        try {
          const frame = JSON.parse(output.line);
          if (frame?.type === "result") result = frame;
        } catch {
          /* Ignore non-protocol startup output. */
        }
        return undefined;
      });
      const exit = yield* Effect.tryPromise({
        try: () => handle.wait(),
        catch: (error) => error,
      });
      if (
        exit.code === 0 &&
        result?.subtype === "success" &&
        result.is_error === false
      )
        return;
      const reasonParts: string[] = [];
      if (typeof result?.result === "string" && result.result.trim()) {
        reasonParts.push(result.result);
      }
      if (typeof result?.error === "string" && result.error.trim()) {
        reasonParts.push(result.error);
      } else if (
        result?.error &&
        typeof result.error === "object" &&
        "message" in result.error &&
        typeof result.error.message === "string" &&
        result.error.message.trim()
      ) {
        reasonParts.push(result.error.message);
      }
      if (Array.isArray(result?.errors)) {
        for (const entry of result.errors) {
          if (typeof entry === "string" && entry.trim()) {
            reasonParts.push(entry);
          }
        }
      }
      const reason = reasonParts.join("\n");
      return yield* Effect.fail(
        new Error(
          subscriptionAuthenticationFailure(reason, stderr) ??
            "Claude could not complete the connection validation request. Check provider availability and account quota.",
        ),
      );
    });
  }
}
