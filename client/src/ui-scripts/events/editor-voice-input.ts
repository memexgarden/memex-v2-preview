export const EDITOR_VOICE_INPUT_SHORTCUT_REQUEST_EVENT =
    'memex-editor-voice-input-shortcut-request'

export interface EditorVoiceInputShortcutRequestDetail {
    handled: boolean
    cleanup: boolean
    focusedElement: Element | null
}

export function requestFocusedEditorVoiceInput(
    ownerDocument: Document,
    options: { cleanup: boolean; focusedElement?: EventTarget | null },
): boolean {
    const ownerWindow = ownerDocument.defaultView
    if (ownerWindow == null) {
        return false
    }

    const detail: EditorVoiceInputShortcutRequestDetail = {
        handled: false,
        cleanup: options.cleanup,
        focusedElement:
            options.focusedElement instanceof ownerWindow.Element
                ? options.focusedElement
                : ownerDocument.activeElement,
    }
    ownerDocument.dispatchEvent(
        new ownerWindow.CustomEvent<EditorVoiceInputShortcutRequestDetail>(
            EDITOR_VOICE_INPUT_SHORTCUT_REQUEST_EVENT,
            { detail },
        ),
    )
    return detail.handled
}
