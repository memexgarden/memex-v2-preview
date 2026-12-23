import type { ServiceWorkerServiceInterface } from "./types";

export class BrowserServiceWorkerService implements ServiceWorkerServiceInterface {
  constructor(
    private readonly deps: { serviceWorkers: ServiceWorkerContainer },
  ) {}

  unregisterMatchingWorkers(
    matchesScriptUrl: (scriptUrl: string) => boolean,
  ): Promise<boolean[]> {
    return this.deps.serviceWorkers
      .getRegistrations()
      .then((registrations) =>
        Promise.all(
          registrations
            .filter(({ installing, waiting, active }) =>
              [installing, waiting, active].some(
                (worker) =>
                  worker != null && matchesScriptUrl(worker.scriptURL),
              ),
            )
            .map((registration) => registration.unregister()),
        ),
      );
  }
}
