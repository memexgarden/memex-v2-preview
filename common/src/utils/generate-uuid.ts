/**
 * Generates a UUID v4.
 * Uses crypto.randomUUID() if available (secure contexts),
 * otherwise falls back to a manual implementation.
 */
export function generateUUID(): string {
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
        return globalThis.crypto.randomUUID()
    }

    // Fallback implementation for non-secure contexts
    // Source: https://stackoverflow.com/questions/105034/how-to-create-a-guid-uuid
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0
        const v = c === 'x' ? r : (r & 0x3) | 0x8
        return v.toString(16)
    })
}
