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
    /** Aborts on cancel, so a status read or a redirect cannot follow it. */
    cancelled: AbortController;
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
      cancelled: new AbortController(),
    };
    return true;
  }
  start = () => this.request<GrokLoginStatus>({ action: "start" });
  getStatus = () =>
    Effect.tryPromise({
      try: (signal) =>
        this.request<GrokLoginStatus>({
          signal: this.login
            ? combineSignals(signal, this.login.cancelled.signal)
            : signal,
        }),
      catch: (error) => error,
    });
  /** The server keeps an accepted completion; only the redirect can be dropped. */
  complete = () =>
    Effect.gen({ self: this }, function* () {
      const cancelled = this.login?.cancelled.signal;
      const { redirect } = yield* Effect.tryPromise({
        try: () => this.request<{ redirect: string }>({ action: "continue" }),
        catch: (error) => error,
      }).pipe(Effect.uninterruptible);
      if (!cancelled?.aborted) window.location.assign(redirect);
    });
  async cancel(): Promise<void> {
    this.login?.cancelled.abort();
    try {
      if (this.login) await this.request({ action: "cancel" });
    } finally {
      this.login = null;
    }
  }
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
  private async request<T>({
    action,
    signal,
  }: {
    action?: string;
    signal?: AbortSignal;
  }): Promise<T> {
    if (!this.login) throw new Error("Start Grok sign-in again.");
    const timeout = AbortSignal.timeout(15_000);
    const response = await fetch(
      `${this.deps.origin}/identity/grok/login?id=${encodeURIComponent(this.login.id)}`,
      {
        method: action ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${this.login.secret}`,
          ...(action
            ? {
                "Content-Type": "application/x-www-form-urlencoded",
              }
            : {}),
        },
        body: action
          ? new URLSearchParams({
              action,
            })
          : undefined,
        cache: "no-store",
        signal: signal ? combineSignals(signal, timeout) : timeout,
      },
    );
    const data = await response.json();
    if (!response.ok)
      throw new Error(
        data.error_description || "Grok sign-in failed. Please start again.",
      );
    return data;
  }
}
