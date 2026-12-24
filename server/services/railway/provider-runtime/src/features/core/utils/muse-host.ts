import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { Deferred, Effect, Stream, type Scope } from "effect";
import { getRecord, getString } from "../../core/utils/record-fields";
import {
  MUSE_AUTH_FILE,
  type ProcessExecutor,
  type RuntimeProcessHandle,
} from "../../provider-execution/types";
import { sleepUnrefEffect } from "./runtime-scope";

// MSP requires UUIDv7 command IDs, independently of JSON-RPC request IDs.
export function museCommandId(): string {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(Date.now(), 0, 6);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function museEnvironment(nativeHome: string): Record<string, string> {
  return {
    HOME: nativeHome,
    XDG_CONFIG_HOME: join(nativeHome, ".config"),
    XDG_DATA_HOME: join(nativeHome, ".local/share"),
    MUSE_AUTH_PATH: join(nativeHome, MUSE_AUTH_FILE),
    // Keep hosted credentials scoped to the disposable home on every OS.
    TBH_CREDENTIAL_BACKEND: "file",
    MUSE_NO_AUTO_UPDATE: "1",
    MUSE_LOGIN: "0",
    BROWSER: "true",
  };
}

export function museRequest(id: string, method: string, params: unknown) {
  return { jsonrpc: "2.0", id, method, params };
}

export function museInitialize() {
  return museRequest("initialize", "initialize", {
    clientInfo: { name: "memex_provider_runtime", version: "0.0.1" },
    capabilities: {
      experimentalApi: true,
      requestedCapabilities: ["sessionMcp"],
      userInputDialogs: false,
    },
  });
}

type MuseRecord = Record<string, unknown>;
type PendingReply = Deferred.Deferred<MuseRecord, Error>;

const REQUEST_TIMEOUT_MS = 20_000;

/**
 * Native MSP over stdio. The process belongs to the Effect scope that opened
 * the host. The login coordinator stores the CLI home as an encrypted
 * credential bundle.
 */
export class MuseHost {
  private readonly requests = new Map<string, PendingReply>();
  private readonly notifications = new Map<string, PendingReply>();
  private readonly stopped = Deferred.makeUnsafe<never, Error>();

  private constructor(private readonly handle: RuntimeProcessHandle) {}

  static open(params: {
    processes: ProcessExecutor;
    command: string;
    nativeHome: string;
    apiKey?: string;
    signal?: AbortSignal;
    readOnly?: boolean;
    onProcess?: (handle: RuntimeProcessHandle) => void;
  }): Effect.Effect<MuseHost, unknown, Scope.Scope> {
    return Effect.gen(function* () {
      const handle = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () =>
            params.processes.start({
              command: params.command,
              args: [
                "serve",
                "--provider",
                "meta",
                ...(params.readOnly
                  ? ["--no-session-log", "--disable-shell", "--disable-write"]
                  : []),
              ],
              cwd: params.nativeHome,
              env: museEnvironment(params.nativeHome),
              secretEnv: params.apiKey ? { META_API_KEY: params.apiKey } : {},
              signal: params.signal,
            }),
          catch: (error) => error,
        }),
        (started) =>
          Effect.promise(() => {
            started.cancel();
            // A failed exit must not replace the result of the session.
            return started.wait().then(
              () => undefined,
              () => undefined,
            );
          }),
      );
      params.onProcess?.(handle);
      const host = new MuseHost(handle);
      yield* Effect.forkScoped(host.read());
      const initialize = museInitialize();
      yield* host.request(initialize.method, initialize.params, initialize.id);
      yield* host.write({ jsonrpc: "2.0", method: "initialized" });
      return host;
    });
  }

  request(
    method: string,
    params: unknown = {},
    id = museCommandId(),
  ): Effect.Effect<MuseRecord, unknown> {
    return Effect.suspend(() => {
      const reply = Deferred.makeUnsafe<MuseRecord, Error>();
      this.requests.set(id, reply);
      return this.write(museRequest(id, method, params)).pipe(
        Effect.andThen(
          this.waitFor(reply, {
            timeoutMs: REQUEST_TIMEOUT_MS,
            timeoutMessage: `Muse ${method} timed out`,
          }),
        ),
        Effect.ensuring(Effect.sync(() => this.requests.delete(id))),
      );
    });
  }

  /**
   * Starts to listen, and gives the wait for the notification. A caller listens
   * before its request, because the notification can precede the response.
   */
  listen(
    method: string,
    timeout?: { timeoutMs: number; timeoutMessage: string },
  ): Effect.Effect<Effect.Effect<MuseRecord, Error>> {
    return Effect.sync(() => {
      const notification = Deferred.makeUnsafe<MuseRecord, Error>();
      this.notifications.set(method, notification);
      return this.waitFor(notification, timeout);
    });
  }

  loginDevice(
    onVerification: (details: {
      verificationUrl: string;
      userCode: string;
    }) => void,
  ): Effect.Effect<void, unknown> {
    return Effect.gen({ self: this }, function* () {
      const completed = yield* this.listen("account/loginCompleted");
      const result = yield* this.request("account/loginStart", {
        type: "deviceCode",
      });
      const verificationUrl = getString(result, "verificationUrl");
      const userCode = getString(result, "userCode");
      if (
        !verificationUrl ||
        !userCode ||
        !URL.canParse(verificationUrl) ||
        new URL(verificationUrl).protocol !== "https:"
      )
        return yield* Effect.fail(
          new Error("Muse returned an invalid device sign-in response"),
        );
      yield* Effect.try({
        try: () => onVerification({ verificationUrl, userCode }),
        catch: (error) => error,
      });
      const outcome = yield* completed;
      if (outcome.outcome !== "granted")
        return yield* Effect.fail(
          new Error(
            getString(outcome, "message") ??
              `Muse sign-in ${String(outcome.outcome)}`,
          ),
        );
      const account = yield* this.request("account/read");
      if (account.state !== "accountLogin")
        return yield* Effect.fail(
          new Error(
            "Muse subscription login did not establish a browser session",
          ),
        );
    });
  }

  private write(message: unknown): Effect.Effect<void, unknown> {
    return Effect.try({
      try: () => this.handle.write(message),
      catch: (error) => error,
    });
  }

  private waitFor(
    reply: PendingReply,
    timeout?: { timeoutMs: number; timeoutMessage: string },
  ): Effect.Effect<MuseRecord, Error> {
    return Effect.raceAllFirst([
      Deferred.await(reply),
      Deferred.await(this.stopped),
      ...(timeout
        ? [
            sleepUnrefEffect(timeout.timeoutMs).pipe(
              Effect.andThen(Effect.fail(new Error(timeout.timeoutMessage))),
            ),
          ]
        : []),
    ]);
  }

  private read(): Effect.Effect<void> {
    return Stream.fromAsyncIterable(this.handle.output, (error) => error).pipe(
      Stream.runForEach((output) =>
        Effect.sync(() => {
          if (output.channel === "stdout") this.receive(output.line);
        }),
      ),
      Effect.ignore,
      Effect.ensuring(
        Effect.sync(() =>
          Deferred.doneUnsafe(
            this.stopped,
            Effect.fail(new Error("Muse Code session host stopped")),
          ),
        ),
      ),
    );
  }

  private receive(line: string): void {
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      return;
    }
    const frame = getRecord(value);
    const pending =
      typeof frame.id === "string" ? this.requests.get(frame.id) : undefined;
    if (pending) {
      Deferred.doneUnsafe(
        pending,
        frame.error
          ? Effect.fail(museRequestError(getRecord(frame.error)))
          : Effect.succeed(getRecord(frame.result)),
      );
    }
    const method = getString(frame, "method");
    const notification = method ? this.notifications.get(method) : undefined;
    if (method && notification) {
      this.notifications.delete(method);
      Deferred.doneUnsafe(
        notification,
        Effect.succeed(getRecord(frame.params)),
      );
    }
  }
}

function museRequestError(error: MuseRecord): Error {
  return new Error(
    error.code === -32601
      ? "This Muse Code runtime does not support the requested session API. Upgrade Muse Code."
      : (getString(error, "message") ?? "Muse rejected the session request"),
  );
}
