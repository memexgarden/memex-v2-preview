import { Effect } from "effect";
import { readDashboardBenchmarkPreference } from "@/features/core/storage/dashboard-benchmark-preference-storage";

type DashboardBenchmarkPhase = {
  name: string;
  startedAt: number;
  endedAt: number;
  duration: number;
};

type DashboardBenchmarkMark = {
  name: string;
  at: number;
};

type DashboardBenchmarkSnapshot = {
  totalElapsed: number;
  phases: DashboardBenchmarkPhase[];
  marks: DashboardBenchmarkMark[];
};

declare global {
  interface Window {
    __memexDashboardLoadBenchmark?: DashboardLoadBenchmark;
  }
}

const QUERY_PARAM = "benchmarkDashboard";

export class DashboardLoadBenchmark {
  private readonly origin = performance.now();
  private readonly activePhases = new Map<string, number[]>();
  private readonly phases: DashboardBenchmarkPhase[] = [];
  private readonly marks: DashboardBenchmarkMark[] = [];
  private flushedReasons = new Set<string>();

  private getElapsedTime() {
    return Number((performance.now() - this.origin).toFixed(1));
  }

  mark(name: string) {
    this.marks.push({
      name,
      at: this.getElapsedTime(),
    });
  }

  begin(name: string) {
    const starts = this.activePhases.get(name) ?? [];
    starts.push(this.getElapsedTime());
    this.activePhases.set(name, starts);
  }

  end(name: string) {
    const starts = this.activePhases.get(name);
    const startedAt = starts?.shift();
    if (starts == null || startedAt == null) {
      return;
    }
    if (starts.length === 0) {
      this.activePhases.delete(name);
    }
    this.recordPhase(name, startedAt);
  }

  private recordPhase(name: string, startedAt: number) {
    const endedAt = this.getElapsedTime();
    this.phases.push({
      name,
      startedAt,
      endedAt,
      duration: Number((endedAt - startedAt).toFixed(1)),
    });
  }

  async time<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
    const startedAt = this.getElapsedTime();
    try {
      return await fn();
    } finally {
      this.recordPhase(name, startedAt);
    }
  }

  snapshot(): DashboardBenchmarkSnapshot {
    return {
      totalElapsed: this.getElapsedTime(),
      phases: [...this.phases].sort((a, b) => a.startedAt - b.startedAt),
      marks: [...this.marks].sort((a, b) => a.at - b.at),
    };
  }

  flush(reason: string) {
    if (this.flushedReasons.has(reason)) {
      return;
    }
    this.flushedReasons.add(reason);

    const snapshot = this.snapshot();
    /* oxlint-disable no-console */
    console.groupCollapsed(
      `[Dashboard Benchmark] ${reason} (${snapshot.totalElapsed}ms)`,
    );
    console.table(snapshot.phases);
    console.table(snapshot.marks);
    console.log("Snapshot:", snapshot);
    console.log(
      'Tips: add ?benchmarkDashboard=1 to the dashboard URL or set localStorage["memex:benchmark-dashboard"]="1"',
    );
    console.groupEnd();
    /* oxlint-enable no-console */
  }
}

export function getDashboardLoadBenchmark(): DashboardLoadBenchmark | null {
  if (typeof window === "undefined") {
    return null;
  }

  if (window.__memexDashboardLoadBenchmark != null) {
    return window.__memexDashboardLoadBenchmark;
  }

  const params = new URLSearchParams(window.location.search);
  const isEnabled =
    params.get(QUERY_PARAM) === "1" || readDashboardBenchmarkPreference(window);

  if (!isEnabled) {
    return null;
  }

  const benchmark = new DashboardLoadBenchmark();
  benchmark.mark("benchmark-enabled");
  window.__memexDashboardLoadBenchmark = benchmark;
  return benchmark;
}

export async function timeDashboardLoad<T>(
  name: string,
  fn: () => Promise<T> | T,
): Promise<T> {
  const benchmark = getDashboardLoadBenchmark();
  if (benchmark == null) {
    return fn();
  }

  return benchmark.time(name, fn);
}

export function timeDashboardLoadEffect(name: string) {
  return <A, E>(work: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.suspend(() => {
      const benchmark = getDashboardLoadBenchmark();
      if (benchmark == null) return work;
      benchmark.begin(name);
      return work.pipe(Effect.ensuring(Effect.sync(() => benchmark.end(name))));
    });
}
