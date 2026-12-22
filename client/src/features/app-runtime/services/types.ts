export interface ServiceWorkerServiceInterface {
  unregisterMatchingWorkers(
    matchesScriptUrl: (scriptUrl: string) => boolean,
  ): Promise<boolean[]>;
}
