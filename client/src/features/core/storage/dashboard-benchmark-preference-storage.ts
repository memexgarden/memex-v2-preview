const STORAGE_KEY = "memex:benchmark-dashboard";

export function readDashboardBenchmarkPreference(
  windowObject: Window,
): boolean {
  try {
    return windowObject.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}
