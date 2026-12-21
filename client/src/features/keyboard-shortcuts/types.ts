import type { KeyboardShortcut } from '@app/common/features/users/types'

export interface ShortcutTriggerEvent {
    shiftKey: boolean
    diagnosticTraceId?: string
}

export interface ShortcutBindingOptions {
    allowShiftModifier?: boolean
    allowInsideEditor?: boolean
    preferFocusedEditorVoiceInput?: boolean
}

export interface KeyboardShortcutsServiceInterface {
    initialize(): Promise<void>
    cleanup(): Promise<void>
    bindShortcut(
        shortcut: KeyboardShortcut,
        onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void,
        options?: ShortcutBindingOptions,
    ): void
    unbindShortcut(
        shortcut: KeyboardShortcut,
        options?: ShortcutBindingOptions,
    ): void
}
