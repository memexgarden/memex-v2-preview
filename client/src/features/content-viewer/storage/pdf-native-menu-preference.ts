const STORAGE_KEY = 'memex:show-embedpdf-native-menu-bar'

export class PdfNativeMenuPreferenceStorage {
    constructor(private readonly localStorage: Storage) {}

    isEnabled(): boolean {
        return this.localStorage.getItem(STORAGE_KEY) === '1'
    }
}

export function readPdfNativeMenuPreference(windowObject: Window): boolean {
    try {
        return new PdfNativeMenuPreferenceStorage(
            windowObject.localStorage,
        ).isEnabled()
    } catch {
        return false
    }
}
