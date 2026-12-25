/** Where the Muse CLI keeps its login, relative to the native home. */
export const MUSE_AUTH_FILE = ".config/muse/auth.json";

export interface ProcessLaunchSpec {
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
  /** Injected only at process launch, never exposed in the launch manifest. */
  secretEnv?: Record<string, string>;
  initialMessages?: unknown[];
  signal?: AbortSignal;
  /**
   * A shutdown waits for the process instead of stopping it, so its signal must
   * have a time limit.
   */
  finishesAtShutdown?: boolean;
}

export interface RuntimeOutputLine {
  channel: "stdout" | "stderr";
  line: string;
}

export interface RuntimeProcessExit {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut?: boolean;
}

export interface RuntimeProcessHandle {
  readonly pid?: number;
  readonly output: AsyncIterable<RuntimeOutputLine>;
  write(message: unknown): void;
  writeInput(value: string): void;
  cancel(): void;
  wait(): Promise<RuntimeProcessExit>;
}

export interface ProcessExecutor {
  start(spec: ProcessLaunchSpec): Promise<RuntimeProcessHandle>;
}
