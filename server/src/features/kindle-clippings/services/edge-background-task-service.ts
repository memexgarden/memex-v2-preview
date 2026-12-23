import type { EdgeBackgroundTaskServiceInterface } from "./types";

export class EdgeBackgroundTaskService implements EdgeBackgroundTaskServiceInterface {
  constructor(
    private readonly deps: {
      getWaitUntil: () => ((promise: Promise<unknown>) => void) | null;
    },
  ) {}

  waitUntil(promise: Promise<unknown>): void {
    this.deps.getWaitUntil()?.(promise);
  }
}
