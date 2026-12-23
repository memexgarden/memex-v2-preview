const STORAGE_KEY = "memex:show-embedpdf-native-menu-bar";

export function readPdfNativeMenuPreference(windowObject: Window): boolean {
  try {
    return windowObject.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}
