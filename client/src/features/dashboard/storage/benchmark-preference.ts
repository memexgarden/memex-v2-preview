const STORAGE_KEY = 'memex:benchmark-dashboard'

export class DashboardBenchmarkPreferenceStorage {
    constructor(private readonly localStorage: Storage) {}

    isEnabled(): boolean {
        return this.localStorage.getItem(STORAGE_KEY) === '1'
    }
}

export function readDashboardBenchmarkPreference(
    windowObject: Window,
): boolean {
    try {
        return new DashboardBenchmarkPreferenceStorage(
            windowObject.localStorage,
        ).isEnabled()
    } catch {
        return false
    }
}
