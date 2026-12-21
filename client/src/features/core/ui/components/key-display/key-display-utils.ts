type Sorensen = (typeof import('@sofie-automation/sorensen'))['default']

const loadSorensen = async (): Promise<Sorensen> =>
    (await import('@sofie-automation/sorensen')).default

export async function getKeyDisplayString(keyCode: string): Promise<string> {
    const isMac = isMacLike()
    const specialKeyMappings: Record<string, string> = {
        Space: 'Space',
        space: 'Space',
        AnyEnter: 'Enter',
        Enter: 'Enter',
        NumpadEnter: 'Enter',
        enter: 'Enter',
        Tab: 'Tab',
        tab: 'Tab',
        Escape: 'Esc',
        esc: 'Esc',
        escape: 'Esc',
        Backspace: '⌫',
        backspace: '⌫',
        Delete: '⌦',
        delete: '⌦',
        ArrowUp: '↑',
        ArrowDown: '↓',
        ArrowLeft: '←',
        ArrowRight: '→',
        up: '↑',
        down: '↓',
        left: '←',
        right: '→',
        Shift: '⇧',
        ShiftLeft: '⇧',
        ShiftRight: '⇧',
        shift: '⇧',
        Control: 'Ctrl',
        ControlLeft: 'Ctrl',
        ControlRight: 'Ctrl',
        Ctrl: 'Ctrl',
        control: 'Ctrl',
        ctrl: 'Ctrl',
        Alt: isMac ? '⌥' : 'Alt',
        AltLeft: isMac ? '⌥' : 'Alt',
        AltRight: isMac ? '⌥' : 'Alt',
        alt: isMac ? '⌥' : 'Alt',
        Option: isMac ? '⌥' : 'Alt',
        option: isMac ? '⌥' : 'Alt',
        Meta: isMac ? '⌘' : 'Win',
        MetaLeft: isMac ? '⌘' : 'Win',
        MetaRight: isMac ? '⌘' : 'Win',
        meta: isMac ? '⌘' : 'Win',
        Command: isMac ? '⌘' : 'Win',
        command: isMac ? '⌘' : 'Win',
        cmd: isMac ? '⌘' : 'Win',
        OSLeft: isMac ? '⌘' : 'Win',
        OSRight: isMac ? '⌘' : 'Win',
        Windows: 'Win',
        windows: 'Win',
        Accel: isMac ? '⌘' : 'Ctrl',
        accel: isMac ? '⌘' : 'Ctrl',
    }

    if (specialKeyMappings[keyCode]) {
        return specialKeyMappings[keyCode]
    }

    if (keyCode.startsWith('Key')) {
        const letter = keyCode.substring(3)
        try {
            const sorensen = await loadSorensen()
            const displayValue = sorensen.getCodeForKey(keyCode)
            return displayValue || letter
        } catch {
            return letter
        }
    }

    if (keyCode.startsWith('Digit')) {
        return keyCode.substring(5)
    }

    if (keyCode.startsWith('F') && keyCode.length <= 3) {
        return keyCode
    }

    if (keyCode.length === 1 && /^[a-z]$/i.test(keyCode)) {
        return keyCode.toUpperCase()
    }

    return keyCode
}

export function parseShortcutString(shortcutString: string): string[] {
    return shortcutString.split('+').map((part) => part.trim())
}

export async function formatShortcutForDisplay(
    shortcutString: string,
): Promise<string> {
    const parts = parseShortcutString(shortcutString)
    const displayParts = await Promise.all(
        parts.map((part) => getKeyDisplayString(part)),
    )
    return displayParts.join(' + ')
}

export async function formatShortcutArrayForDisplay(
    shortcutArray: string[],
): Promise<string> {
    if (shortcutArray.length !== 2) {
        return ''
    }

    const [modifier, key] = shortcutArray
    const modifierDisplay = await getKeyDisplayString(
        normalizeModifierToSorensen(modifier),
    )
    const keyDisplay = await getKeyDisplayString(convertToKeyCode(key))

    return `${modifierDisplay} + ${keyDisplay}`
}

function normalizeModifierToSorensen(modifier: string): string {
    const lower = modifier.toLowerCase()

    switch (lower) {
        case 'cmd':
        case 'command':
        case 'meta':
            return 'Accel'
        case 'control':
        case 'ctrl':
            return 'Control'
        case 'option':
        case 'alt':
            return 'Alt'
        case 'shift':
            return 'Shift'
        default:
            return modifier
    }
}

function convertToKeyCode(key: string): string {
    const lower = key.toLowerCase()

    if (lower === 'enter') return 'AnyEnter'
    if (lower === 'space') return 'Space'
    if (lower === 'tab') return 'Tab'
    if (lower === 'escape' || lower === 'esc') return 'Escape'
    if (lower === 'backspace') return 'Backspace'
    if (lower === 'delete') return 'Delete'

    if (lower >= 'a' && lower <= 'z') {
        return lower.toUpperCase()
    }

    if (lower >= '0' && lower <= '9') {
        return `Digit${lower}`
    }

    if (lower.startsWith('f') && lower.length <= 3) {
        const num = parseInt(lower.substring(1), 10)
        if (!isNaN(num) && num >= 1 && num <= 12) {
            return `F${num}`
        }
    }

    if (lower === 'arrowup') return 'ArrowUp'
    if (lower === 'arrowdown') return 'ArrowDown'
    if (lower === 'arrowleft') return 'ArrowLeft'
    if (lower === 'arrowright') return 'ArrowRight'

    return key
}

function isMacLike(): boolean {
    return (
        typeof navigator !== 'undefined' &&
        /Mac|iPhone|iPad|iPod/.test(navigator.platform)
    )
}
