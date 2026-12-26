import type { Effect } from "effect";
import { LatestRequest } from "@app/common/features/cancellation/utils/latest-request";
import { runCacheRead } from "@/features/core/utils/cache-read";

type PageWorkKind =
  "resolve" | "savedState" | "savedNotes" | "helperState" | "content";

/** The work for one page scope: the newest of each kind, until the page leaves. */
export class PageWork {
  private readonly requests = new Map<PageWorkKind, LatestRequest>();

  constructor(
    private readonly deps: {
      signal: AbortSignal;
      reportError(error: unknown, context: string): void;
    },
  ) {}

  /** The end of the work with its page is no failure. */
  start(params: {
    kind: PageWorkKind;
    context: string;
    work: Effect.Effect<void, unknown>;
  }): void {
    let request = this.requests.get(params.kind);
    if (!request) {
      request = new LatestRequest(this.deps.signal);
      this.requests.set(params.kind, request);
    }
    const signal = request.start();
    void runCacheRead(params.work, signal).catch((error) => {
      if (!signal.aborted) this.deps.reportError(error, params.context);
    });
  }

  cancel(): void {
    for (const request of this.requests.values()) request.cancel();
  }
}
