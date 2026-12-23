import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type {
  ClaudeLoginServiceInterface,
  ClaudeLoginStatus,
} from "@/features/auth/services/types";

/** Browser transport for a single, server-owned Claude login ceremony. */
export class ClaudeLoginService implements ClaudeLoginServiceInterface {
  private login: {
    id: string;
    secret: string;
  } | null = null;
  constructor(private readonly deps: { origin: string }) {}
  /** Reads the login from the page URL, or from a hash captured elsewhere (the sign-in frame). */
  resume(capturedHash?: string): boolean {
    if (this.login && capturedHash == null) return true;
    const hash = new URLSearchParams(
      (capturedHash ?? window.location.hash).slice(1),
    );
    const id = hash.get("claude_login");
    const secret = hash.get("claude_secret");
    if (!id && !secret) return false;
    if (capturedHash == null) {
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search,
      );
    }
    if (
      !/^[A-Za-z0-9_-]{43}$/.test(id ?? "") ||
      !/^[A-Za-z0-9_-]{43}$/.test(secret ?? "")
    ) {
      throw new Error("Claude sign-in is invalid. Please start again.");
    }
    this.login = {
      id: id!,
      secret: secret!,
    };
    return true;
  }
  start = () => this.request<ClaudeLoginStatus>({ action: "start" });
  getStatus = () => this.request<ClaudeLoginStatus>();
  submitCode = (code: string) =>
    this.request<ClaudeLoginStatus>({
      action: "submit_code",
      params: { code },
    });
  complete = () =>
    Effect.gen({ self: this }, function* () {
      const { redirect } = yield* this.request<{ redirect: string }>({
        action: "continue",
      });
      yield* Effect.try({
        try: () => window.location.assign(redirect),
        catch: (error) => error,
      });
    });
  cancel = () =>
    Effect.suspend(() => {
      const login = this.login;
      if (!login) return Effect.void;
      return this.request({ action: "cancel" }).pipe(
        Effect.asVoid,
        Effect.ensuring(
          Effect.sync(() => {
            if (this.login === login) this.login = null;
          }),
        ),
      );
    });
  open(url: string): void {
    const destination = new URL(url).origin;
    if (
      ![
        "https://claude.com",
        "https://platform.claude.com",
        "https://console.anthropic.com",
      ].includes(destination)
    ) {
      throw new Error("Unexpected Claude sign-in destination");
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }
  /** A request with an action changes the login, so interruption never stops it. */
  private request<T>({
    action,
    params,
  }: {
    action?: string;
    params?: Record<string, string>;
  } = {}): Effect.Effect<T, unknown> {
    const send = Effect.gen({ self: this }, function* () {
      const login = this.login;
      if (!login) {
        return yield* Effect.fail(new Error("Start Claude sign-in again."));
      }
      const signal = combineSignals(
        yield* Effect.abortSignal,
        AbortSignal.timeout(15_000),
      );
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(
            `${this.deps.origin}/identity/claude/login?id=${encodeURIComponent(login.id)}`,
            {
              method: action ? "POST" : "GET",
              headers: {
                Authorization: `Bearer ${login.secret}`,
                ...(action
                  ? { "Content-Type": "application/x-www-form-urlencoded" }
                  : {}),
              },
              body: action
                ? new URLSearchParams({ action, ...params })
                : undefined,
              cache: "no-store",
              signal,
            },
          ),
        catch: (error) => error,
      });
      const data = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: (error) => error,
      });
      if (!response.ok || !data) {
        return yield* Effect.fail(
          new Error(
            data?.error_description ||
              "Claude sign-in failed. Please start again.",
          ),
        );
      }
      return data as T;
    }).pipe(Effect.scoped);
    return action ? Effect.uninterruptible(send) : send;
  }
}
