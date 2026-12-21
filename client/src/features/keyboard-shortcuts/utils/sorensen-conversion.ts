import type { KeyboardShortcut } from '@app/common/features/users/types'

export function convertNormalizedToSorensen(
    normalizedShortcut: KeyboardShortcut,
): string | null {
    if (!Array.isArray(normalizedShortcut) || normalizedShortcut.length < 2) {
        return null
    }

    const parts: string[] = []

    for (const part of normalizedShortcut) {
        if (typeof part !== 'string' || !part.trim()) {
            return null
        }

        const sorensenKeycode = convertNormalizedKeyToSorensen(part)

        if (!sorensenKeycode) {
            return null
        }

        parts.push(sorensenKeycode)
    }

    return parts.join('+')
}

function convertNormalizedKeyToSorensen(normalizedKey: string): string | null {
    const lower = normalizedKey.toLowerCase()

    const modifierMap: Record<string, string> = {
        cmd: 'Accel',
        command: 'Accel',
        meta: 'Accel',
        control: 'Control',
        ctrl: 'Control',
        option: 'Alt',
        alt: 'Alt',
        shift: 'Shift',
    }

    if (modifierMap[lower]) {
        return modifierMap[lower]
    }

    if (lower >= 'a' && lower <= 'z') {
        return `Key${lower.toUpperCase()}`
    }

    if (lower >= '0' && lower <= '9') {
        return `Digit${lower}`
    }

    if (lower === 'up') return 'ArrowUp'
    if (lower === 'down') return 'ArrowDown'
    if (lower === 'left') return 'ArrowLeft'
    if (lower === 'right') return 'ArrowRight'

    if (lower.startsWith('f') && lower.length <= 3) {
        const num = parseInt(lower.substring(1), 10)
        if (!isNaN(num) && num >= 1 && num <= 12) {
            return `F${num}`
        }
    }

    const specialKeys: Record<string, string> = {
        enter: 'AnyEnter',
        space: 'Space',
        tab: 'Tab',
        escape: 'Escape',
        esc: 'Escape',
        backspace: 'Backspace',
        delete: 'Delete',
    }

    return specialKeys[lower] || null
}
