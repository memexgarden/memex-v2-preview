export const RESULT_CARD_EDITABLE_KEY_TARGET_SELECTOR = [
    'input',
    'textarea',
    'select',
    '[contenteditable="true"]',
    '[role="textbox"]',
].join(',')

export const isKeyboardEventFromEditableTarget = (
    event: globalThis.KeyboardEvent,
): boolean => {
    const target = event.target
    return (
        target instanceof Element &&
        target.closest(RESULT_CARD_EDITABLE_KEY_TARGET_SELECTOR) != null
    )
}

export const isKeyboardEventFromMenuItem = (
    event: globalThis.KeyboardEvent,
): boolean => {
    // The extension renders the menu in a shadow root, which retargets `event.target`.
    const target = event.composedPath()[0]
    return (
        target instanceof Element && target.closest('[role="menuitem"]') != null
    )
}

export const normalizeShortcutKey = (value: string): string => {
    if (value === ' ') {
        return 'space'
    }
    const key = value.trim().toLowerCase()
    if (key.startsWith('key') && key.length === 4) {
        return key.slice(3)
    }
    if (key.startsWith('digit') && key.length === 6) {
        return key.slice(5)
    }
    return key
}

export const isShortcutModifier = (value: string): boolean =>
    [
        'cmd',
        'command',
        'meta',
        'accel',
        'ctrl',
        'control',
        'alt',
        'option',
        'shift',
    ].includes(normalizeShortcutKey(value))

export const keyboardEventMatchesShortcut = (
    event: globalThis.KeyboardEvent,
    shortcut: string[],
): boolean => {
    if (shortcut.length === 0 || event.repeat) {
        return false
    }
    const normalizedParts = shortcut.map(normalizeShortcutKey)
    const expectedKey = normalizedParts.find(
        (part) => !isShortcutModifier(part),
    )
    if (expectedKey == null) {
        return false
    }
    const eventKeys = new Set([
        normalizeShortcutKey(event.key),
        normalizeShortcutKey(event.code),
    ])
    if (!eventKeys.has(expectedKey)) {
        return false
    }
    const expectsAccel = normalizedParts.some((part) =>
        ['cmd', 'command', 'meta', 'accel'].includes(part),
    )
    const expectsCtrl = normalizedParts.some((part) =>
        ['ctrl', 'control'].includes(part),
    )
    const expectsAlt = normalizedParts.some((part) =>
        ['alt', 'option'].includes(part),
    )
    const expectsShift = normalizedParts.includes('shift')
    const accelPressed = event.metaKey || event.ctrlKey
    const systemModifierMatches = expectsAccel
        ? accelPressed
        : expectsCtrl
          ? !event.metaKey && event.ctrlKey
          : !event.metaKey && !event.ctrlKey
    return (
        systemModifierMatches &&
        (expectsAlt ? event.altKey : !event.altKey) &&
        (expectsShift ? event.shiftKey : !event.shiftKey)
    )
}
