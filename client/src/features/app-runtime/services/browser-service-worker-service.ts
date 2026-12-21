export interface ServiceWorkerServiceInterface {
    unregisterMatchingWorkers(
        matchesScriptUrl: (scriptUrl: string) => boolean,
    ): Promise<boolean[]>
}

export class BrowserServiceWorkerService implements ServiceWorkerServiceInterface {
    constructor(private readonly serviceWorkers: ServiceWorkerContainer) {}

    unregisterMatchingWorkers(
        matchesScriptUrl: (scriptUrl: string) => boolean,
    ): Promise<boolean[]> {
        return this.serviceWorkers
            .getRegistrations()
            .then((registrations) =>
                Promise.all(
                    registrations
                        .filter(({ installing, waiting, active }) =>
                            [installing, waiting, active].some(
                                (worker) =>
                                    worker != null &&
                                    matchesScriptUrl(worker.scriptURL),
                            ),
                        )
                        .map((registration) => registration.unregister()),
                ),
            )
    }
}
