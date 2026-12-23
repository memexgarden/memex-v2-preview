import { Effect } from "effect";
import { combineSignals } from "@app/common/features/core/utils/combine-signals";
import type {
  GrokLoginServiceInterface,
  GrokLoginStatus,
} from "@/features/auth/services/types";

/** Browser transport for a single, server-owned Grok login ceremony. */
export class GrokLoginService implements GrokLoginServiceInterface {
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
    const id = hash.get("grok_login");
    const secret = hash.get("grok_secret");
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
      throw new Error("Grok sign-in is invalid. Please start again.");
    }
    this.login = {
      id: id!,
      secret: secret!,
    };
    return true;
  }
  start = () => this.request<GrokLoginStatus>({ action: "start" });
  getStatus = () => this.request<GrokLoginStatus>();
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
  async copyAndOpen(code: string, url: string): Promise<void> {
    const destination = new URL(url);
    if (
      destination.protocol !== "https:" ||
      ![
        "auth.x.ai",
        "accounts.x.ai",
        "grok.com",
        "www.grok.com",
        "x.ai",
        "www.x.ai",
      ].includes(destination.hostname)
    ) {
      throw new Error("Unexpected Grok sign-in destination");
    }
    const copied = navigator.clipboard.writeText(code);
    window.open(url, "_blank", "noopener,noreferrer");
    await copied;
  }
  /** A request with an action changes the login, so interruption never stops it. */
  private request<T>({
    action,
  }: {
    action?: string;
  } = {}): Effect.Effect<T, unknown> {
    const send = Effect.gen({ self: this }, function* () {
      const login = this.login;
      if (!login) {
        return yield* Effect.fail(new Error("Start Grok sign-in again."));
      }
      const signal = combineSignals(
        yield* Effect.abortSignal,
        AbortSignal.timeout(15_000),
      );
      const response = yield* Effect.tryPromise({
        try: () =>
          fetch(
            `${this.deps.origin}/identity/grok/login?id=${encodeURIComponent(login.id)}`,
            {
              method: action ? "POST" : "GET",
              headers: {
                Authorization: `Bearer ${login.secret}`,
                ...(action
                  ? { "Content-Type": "application/x-www-form-urlencoded" }
                  : {}),
              },
              body: action ? new URLSearchParams({ action }) : undefined,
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
              "Grok sign-in failed. Please start again.",
          ),
        );
      }
      return data as T;
    }).pipe(Effect.scoped);
    return action ? Effect.uninterruptible(send) : send;
  }
}
