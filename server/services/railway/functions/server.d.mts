import type { RequestListener, Server } from "node:http";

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
export function createFunctionsTierServer(
  manifest: { tier: string },
  handler: RequestListener,
): Server;
export function closeFunctionsServer(server: Server): Promise<void>;
