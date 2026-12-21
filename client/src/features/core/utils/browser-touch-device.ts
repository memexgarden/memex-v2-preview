export function isBrowserTouchDevice(windowObject: Window = window): boolean {
    return windowObject.navigator.maxTouchPoints > 0
}
