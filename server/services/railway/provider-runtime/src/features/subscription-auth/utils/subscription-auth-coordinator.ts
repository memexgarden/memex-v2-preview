import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Cause, Effect } from "effect";
import type {
  AiRuntimeCapabilitySnapshot,
  AiRuntimeConnection,
  AiRuntimeProvider,
} from "../../core/types";
import { aiRuntimeProviderSupportsSubscription } from "../../core/utils/common-runtime-values";
import {
  captureMuseCredential,
  serializeNativeHome,
} from "../../core/utils/native-home-bundle";
import { attempt, cleanUp } from "../../core/utils/attempt";
import { readProcessOutput } from "../../core/utils/process-output";
import type { AiRuntimeStorageInterface } from "../../provider-state/types";
import { MuseHost } from "../../core/utils/muse-host";
import type {
  ProcessExecutor,
  RuntimeProcessHandle,
} from "../../provider-execution/types";

export interface SubscriptionAuthCeremony {
  id: string;
  userId: string;
  provider: AiRuntimeProvider;
  status:
    | "pending"
    | "waiting_for_user"
    | "completed"
    | "failed"
    | "cancelled"
    | "expired";
  verificationUrl?: string;
  userCode?: string;
  instructions?: string;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  connection?: AiRuntimeConnection;
  error?: string;
}

interface LoginParams {
  displayName: string;
  /** Takes the credential in place of a new connection. */
  onCredentials?: (credential: string) => Effect.Effect<void, unknown>;
}

type CeremonyListener = (ceremony: SubscriptionAuthCeremony) => void;

const SUBSCRIPTION_AUTH_TTL_MS = 15 * 60_000;

export function isTerminalCeremony(
  ceremony: SubscriptionAuthCeremony,
): boolean {
  return ["completed", "failed", "cancelled", "expired"].includes(
    ceremony.status,
  );
}

const ANSI_ESCAPE_SEQUENCE = new RegExp(
  `${String.fromCharCode(0x1b)}\\[[0-?]*[ -/]*[@-~]`,
  "g",
);
const ANSI_OSC_SEQUENCE = new RegExp(
  `${String.fromCharCode(0x1b)}\\][^${String.fromCharCode(0x07)}]*(?:${String.fromCharCode(0x07)}|${String.fromCharCode(0x1b)}\\\\)`,
  "g",
);

function stripAnsiEscapeSequences(value: string): string {
  return value.replace(ANSI_OSC_SEQUENCE, "").replace(ANSI_ESCAPE_SEQUENCE, "");
}

function extractDeviceUserCode(line: string): string | undefined {
  const text = line.replace(/https?:\/\/\S+/g, "");
  const hyphenatedCode = text.match(
    /\b([A-Z0-9]{3,}(?:-[A-Z0-9]{3,})+)\b/,
  )?.[1];
  if (hyphenatedCode) return hyphenatedCode;

  return text.match(/\b(?:user\s+code|code)\s*[:=]\s*([A-Z0-9]{4,})\b/i)?.[1];
}

export class SubscriptionAuthCoordinator {
  private readonly ceremonies = new Map<string, SubscriptionAuthCeremony>();
  private readonly processes = new Map<string, RuntimeProcessHandle>();
  private readonly savingCredentials = new Set<string>();
  /** The logins whose home still exists. */
  private readonly running = new Set<string>();
  private readonly listeners = new Map<string, Set<CeremonyListener>>();
  private readonly expirationTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    private readonly processExecutor: ProcessExecutor,
    private readonly storage: Pick<
      AiRuntimeStorageInterface,
      "connectCodexSubscription" | "createConnection"
    >,
    private readonly commands: Record<AiRuntimeProvider, string>,
    private readonly capabilities: Record<
      AiRuntimeProvider,
      AiRuntimeCapabilitySnapshot
    >,
    private readonly onConnected: (connection: AiRuntimeConnection) => void,
  ) {}

  /** Also after the end of a login, until its home is removed. */
  hasActiveCeremonies(): boolean {
    return this.running.size > 0;
  }

  shutdown(): void {
    for (const timer of this.expirationTimers.values()) {
      clearTimeout(timer);
    }
    this.expirationTimers.clear();
    for (const handle of this.processes.values()) {
      handle.cancel();
    }
  }

  start(
    params: LoginParams & { userId: string; provider: AiRuntimeProvider },
  ): Effect.Effect<SubscriptionAuthCeremony, unknown> {
    const { userId, provider } = params;
    return Effect.gen({ self: this }, function* () {
      if (!aiRuntimeProviderSupportsSubscription(provider)) {
        return yield* Effect.fail(
          new Error(`${provider} does not support subscription login`),
        );
      }
      const nativeHome = yield* attempt(() =>
        mkdtemp(join(tmpdir(), "memex-provider-auth-")),
      );
      this.cancelActiveCeremonies(userId, provider);
      const now = new Date();
      const ceremony: SubscriptionAuthCeremony = {
        id: randomUUID(),
        userId,
        provider,
        status: "pending",
        createdAt: now.toISOString(),
        updatedAt: now.toISOString(),
        expiresAt: new Date(
          now.getTime() + SUBSCRIPTION_AUTH_TTL_MS,
        ).toISOString(),
      };
      this.ceremonies.set(ceremony.id, ceremony);
      this.running.add(ceremony.id);
      this.scheduleExpiration(ceremony);
      // Detached, because the login goes on after the answer to its request.
      yield* Effect.forkDetach(this.run(ceremony, nativeHome, params));
      return ceremony;
    }).pipe(Effect.uninterruptible);
  }

  get(userId: string, ceremonyId: string): SubscriptionAuthCeremony {
    const ceremony = this.ceremonies.get(ceremonyId);
    if (!ceremony || ceremony.userId !== userId) {
      throw new Error("Subscription login ceremony not found");
    }
    return ceremony;
  }

  subscribe(
    userId: string,
    ceremonyId: string,
    listener: CeremonyListener,
  ): () => void {
    this.get(userId, ceremonyId);
    const listeners =
      this.listeners.get(ceremonyId) ?? new Set<CeremonyListener>();
    listeners.add(listener);
    this.listeners.set(ceremonyId, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(ceremonyId);
    };
  }

  cancel(userId: string, ceremonyId: string): boolean {
    const ceremony = this.get(userId, ceremonyId);
    if (isTerminalCeremony(ceremony)) return true;
    if (this.savingCredentials.has(ceremonyId)) return false;
    this.processes.get(ceremonyId)?.cancel();
    this.update(ceremonyId, { ...ceremony, status: "cancelled" });
    return true;
  }

  submitCode(userId: string, ceremonyId: string, code: string): void {
    const ceremony = this.get(userId, ceremonyId);
    const trimmedCode = code.trim();
    if (
      ceremony.provider !== "claude" ||
      ceremony.status !== "waiting_for_user" ||
      !trimmedCode ||
      trimmedCode.length > 4096
    ) {
      throw new Error("Claude authorization code is invalid");
    }
    const process = this.processes.get(ceremonyId);
    if (!process) throw new Error("Claude login is no longer running");
    process.writeInput(trimmedCode);
  }

  private cancelActiveCeremonies(
    userId: string,
    provider: AiRuntimeProvider,
  ): void {
    for (const ceremony of this.ceremonies.values()) {
      if (
        ceremony.userId === userId &&
        ceremony.provider === provider &&
        !isTerminalCeremony(ceremony)
      ) {
        this.cancel(userId, ceremony.id);
      }
    }
  }

  private scheduleExpiration(ceremony: SubscriptionAuthCeremony): void {
    const timer = setTimeout(() => {
      const current = this.findOpen(ceremony.id);
      if (!current) return;
      this.processes.get(ceremony.id)?.cancel();
      this.update(ceremony.id, {
        ...current,
        status: "expired",
        error: "Subscription login expired",
      });
    }, SUBSCRIPTION_AUTH_TTL_MS);
    timer.unref();
    this.expirationTimers.set(ceremony.id, timer);
  }

  private clearExpiration(ceremonyId: string): void {
    const timer = this.expirationTimers.get(ceremonyId);
    if (timer) clearTimeout(timer);
    this.expirationTimers.delete(ceremonyId);
  }

  private beginCredentialSave(
    id: string,
  ): SubscriptionAuthCeremony | undefined {
    const ceremony = this.findOpen(id);
    if (!ceremony) return;
    this.savingCredentials.add(id);
    this.clearExpiration(id);
    return ceremony;
  }

  /** The login, unless it ended by a cancel, its expiry or a failure. */
  private findOpen(id: string): SubscriptionAuthCeremony | undefined {
    const ceremony = this.ceremonies.get(id);
    return ceremony && !isTerminalCeremony(ceremony) ? ceremony : undefined;
  }

  private run(
    ceremony: SubscriptionAuthCeremony,
    nativeHome: string,
    params: LoginParams,
  ): Effect.Effect<void> {
    const { id, provider } = ceremony;
    return this.logIn(ceremony, nativeHome, params).pipe(
      Effect.catchCause((cause) =>
        Effect.sync(() => {
          const current = this.findOpen(id);
          if (!current) return;
          const error = Cause.squash(cause);
          this.update(id, {
            ...current,
            status: "failed",
            error: error instanceof Error ? error.message : String(error),
          });
        }),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          this.savingCredentials.delete(id);
          this.processes.delete(id);
        }),
      ),
      Effect.ensuring(
        cleanUp(
          attempt(() => rm(nativeHome, { recursive: true, force: true })),
          { provider, resource: "login home" },
        ),
      ),
      Effect.ensuring(Effect.sync(() => this.running.delete(id))),
    );
  }

  private logIn(
    { id, userId, provider }: SubscriptionAuthCeremony,
    nativeHome: string,
    { displayName, onCredentials }: LoginParams,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      if (provider === "muse") yield* this.loginMuse(id, nativeHome);
      else if (!(yield* this.runLoginCommand(id, provider, nativeHome))) return;
      const credential = yield* attempt(() => serializeNativeHome(nativeHome));
      if (provider === "muse")
        yield* captureMuseCredential(credential, nativeHome);
      const saving = this.beginCredentialSave(id);
      if (!saving) return;
      if (onCredentials) {
        yield* onCredentials(credential);
        this.update(id, { ...saving, status: "completed" });
        return;
      }
      const account = {
        userId,
        displayName,
        credential,
        capabilities: this.capabilities[provider],
      };
      const connection = yield* provider === "codex"
        ? this.storage.connectCodexSubscription(account)
        : this.storage.createConnection({
            ...account,
            provider,
            authMode: "subscription",
          });
      this.update(id, { ...saving, status: "completed", connection });
      this.onConnected(connection);
    });
  }

  /** Gives true when the command signed in and the login is still open. */
  private runLoginCommand(
    id: string,
    provider: AiRuntimeProvider,
    nativeHome: string,
  ): Effect.Effect<boolean, unknown> {
    return Effect.gen({ self: this }, function* () {
      const handle = yield* attempt(() =>
        this.processExecutor.start({
          command: this.commands[provider],
          args: this.authArgs(provider),
          cwd: nativeHome,
          env: this.authEnv(provider, nativeHome),
        }),
      );
      const started = this.findOpen(id);
      if (!started) {
        handle.cancel();
        yield* attempt(() => handle.wait());
        return false;
      }
      this.processes.set(id, handle);
      this.update(id, { ...started, status: "waiting_for_user" });

      const [exit] = yield* Effect.all(
        [
          attempt(() => handle.wait()),
          readProcessOutput(handle, (output) => {
            this.showInstructions(id, output.line);
            return undefined;
          }),
        ],
        { concurrency: "unbounded" },
      );
      const current = this.findOpen(id);
      if (!current) return false;
      if (exit.code === 0) return true;
      this.update(id, {
        ...current,
        status: "failed",
        error: `Provider login exited with code ${String(exit.code)}`,
      });
      return false;
    });
  }

  /** Shows the user the address and the code that the command prints. */
  private showInstructions(id: string, output: string): void {
    const current = this.findOpen(id);
    if (!current) return;
    const line = stripAnsiEscapeSequences(output);
    const uri = line.match(/https?:\/\/\S+/)?.[0];
    const code =
      current.provider === "claude" ? undefined : extractDeviceUserCode(line);
    if (!uri && !code) return;
    this.update(id, {
      ...current,
      verificationUrl: uri ?? current.verificationUrl,
      userCode: code ?? current.userCode,
    });
  }

  private loginMuse(
    ceremonyId: string,
    nativeHome: string,
  ): Effect.Effect<void, unknown> {
    return Effect.scoped(
      Effect.gen({ self: this }, function* () {
        const host = yield* MuseHost.open({
          processes: this.processExecutor,
          command: this.commands.muse,
          nativeHome,
          onProcess: (handle) => {
            if (this.findOpen(ceremonyId))
              this.processes.set(ceremonyId, handle);
            else handle.cancel();
          },
        });
        yield* host.loginDevice((details) => {
          const current = this.findOpen(ceremonyId);
          if (!current) return;
          this.update(ceremonyId, {
            ...current,
            ...details,
            status: "waiting_for_user",
            instructions:
              "Sign in with the Meta account that holds your Muse Code subscription.",
          });
        });
      }),
    );
  }

  private authArgs(provider: AiRuntimeProvider): string[] {
    switch (provider) {
      case "codex":
        return [
          "login",
          "--device-auth",
          "-c",
          'cli_auth_credentials_store="file"',
        ];
      case "claude":
        return ["auth", "login"];
      case "grok":
        return ["login", "--device-auth"];
      case "kimi":
        return ["login"];
      case "qwen":
        throw new Error("Qwen does not support subscription login");
      case "openrouter":
        throw new Error("OpenRouter does not support subscription login");
      case "muse":
        throw new Error("Muse login requires the native session protocol");
    }
  }

  private authEnv(
    provider: AiRuntimeProvider,
    nativeHome: string,
  ): Record<string, string> {
    switch (provider) {
      case "codex":
        return { HOME: nativeHome, CODEX_HOME: nativeHome };
      case "claude":
        return {
          HOME: nativeHome,
          CLAUDE_CONFIG_DIR: nativeHome,
          BROWSER: "true",
        };
      case "grok":
        return { HOME: nativeHome, GROK_HOME: nativeHome };
      case "kimi":
        return {
          HOME: nativeHome,
          KIMI_CODE_HOME: nativeHome,
          KIMI_DISABLE_TELEMETRY: "1",
          KIMI_CODE_NO_AUTO_UPDATE: "1",
        };
      case "qwen":
        throw new Error("Qwen does not support subscription login");
      case "openrouter":
        throw new Error("OpenRouter does not support subscription login");
      case "muse":
        throw new Error("Muse login requires the native session protocol");
    }
  }

  private update(id: string, ceremony: SubscriptionAuthCeremony): void {
    const updated = { ...ceremony, updatedAt: new Date().toISOString() };
    if (isTerminalCeremony(updated)) {
      delete updated.verificationUrl;
      delete updated.userCode;
      delete updated.instructions;
      this.clearExpiration(id);
      const timer = setTimeout(() => {
        this.ceremonies.delete(id);
        this.listeners.delete(id);
        this.expirationTimers.delete(id);
      }, SUBSCRIPTION_AUTH_TTL_MS);
      timer.unref();
      this.expirationTimers.set(id, timer);
    }
    this.ceremonies.set(id, updated);
    for (const listener of this.listeners.get(id) ?? []) listener(updated);
  }
}
