export function createFunctionsRuntime(options?: {
  env?: Record<string, string | undefined>;
  baseUrl?: string;
}): {
  resumeInterruptedSaves(
    manifest: { functions: { slug: string }[] },
    options: { signal: AbortSignal },
  ): void;
  waitForBackgroundTasks(): Promise<void>;
  backgroundTasks: Set<Promise<unknown>>;
};
