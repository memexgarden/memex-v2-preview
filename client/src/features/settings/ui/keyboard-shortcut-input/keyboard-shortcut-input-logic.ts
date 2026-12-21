import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import { Logic } from '@app/common/features/core/logic/logic'

type ShortcutPointerEvent = {
    preventDefault: () => void
    stopPropagation: () => void
}
const shortcutModifiers = ['cmd', 'ctrl', 'alt', 'shift']
export interface KeyboardShortcutInputLogicState {
    isEditing: boolean
    selectedKeys: string[]
    keysPressedCounter: number
    pressedKeyCodes: Set<string>
    selectedKeysRef: string[]
}
export interface KeyboardShortcutInputLogicDependencies {
    value: [string, string]
    disabled?: boolean
    onSave: (newShortcut: [string, string]) => Promise<void>
}
export class KeyboardShortcutInputLogic extends Logic<
    { logger: LoggerServiceInterface } & {
        initialInputs: KeyboardShortcutInputLogicDependencies
    },
    KeyboardShortcutInputLogicState
> {
    private keyDownHandler: ((event: KeyboardEvent) => void) | null = null
    private keyUpHandler: ((event: KeyboardEvent) => void) | null = null
    private clickOutsideHandler: ((event: MouseEvent) => void) | null = null
    private clickTimeoutRef: ReturnType<typeof setTimeout> | null = null
    private containerRef: HTMLDivElement | null = null
    constructor(
        deps: { logger: LoggerServiceInterface } & {
            initialInputs: KeyboardShortcutInputLogicDependencies
        },
    ) {
        super({
            deps,
            initialState: {
                isEditing: false,
                selectedKeys: [],
                keysPressedCounter: 0,
                pressedKeyCodes: new Set(),
                selectedKeysRef: [],
            },
        })
    }
    protected async onCleanup(): Promise<void> {
        this.removeEventListeners()
        if (this.clickTimeoutRef) {
            clearTimeout(this.clickTimeoutRef)
            this.clickTimeoutRef = null
        }
    }
    setContainerRef = (ref: HTMLDivElement | null) => {
        this.containerRef = ref
    }
    startEditing = () => {
        if (this.currentInputs.disabled) {
            return
        }
        const wasEditing = this.state.isEditing
        this.setState({
            isEditing: true,
            selectedKeys: [],
            selectedKeysRef: [],
            keysPressedCounter: 0,
            pressedKeyCodes: new Set(),
        })
        if (!wasEditing) {
            this.setupEventListeners()
        }
    }
    stopEditing = () => {
        this.setState({
            isEditing: false,
            selectedKeys: [],
            selectedKeysRef: [],
            keysPressedCounter: 0,
            pressedKeyCodes: new Set(),
        })
        this.removeEventListeners()
    }
    private setupEventListeners = () => {
        this.removeEventListeners()
        this.keyDownHandler = (event: KeyboardEvent) => {
            event.preventDefault()
            event.stopPropagation()
            const state = this.state
            if (event.code === 'Escape') {
                if (state.selectedKeysRef.length === 0) {
                    this.stopEditing()
                }
                return
            }
            if (!state.pressedKeyCodes.has(event.code)) {
                const newPressedKeyCodes = new Set(state.pressedKeyCodes)
                newPressedKeyCodes.add(event.code)
                const newKeysPressedCounter = state.keysPressedCounter + 1
                const sorensenKeycode = this.convertToSorensenKeycode(
                    event.code,
                )
                if (sorensenKeycode) {
                    const updatedSelectedKeys = state.selectedKeysRef.includes(
                        sorensenKeycode,
                    )
                        ? state.selectedKeysRef
                        : [...state.selectedKeysRef, sorensenKeycode]
                    this.setState({
                        pressedKeyCodes: newPressedKeyCodes,
                        keysPressedCounter: newKeysPressedCounter,
                        selectedKeys: updatedSelectedKeys,
                        selectedKeysRef: updatedSelectedKeys,
                    })
                } else {
                    this.setState({
                        pressedKeyCodes: newPressedKeyCodes,
                        keysPressedCounter: newKeysPressedCounter,
                    })
                }
            }
        }
        this.keyUpHandler = async (event: KeyboardEvent) => {
            event.preventDefault()
            event.stopPropagation()
            if (event.code === 'Escape') {
                return
            }
            const state = this.state
            if (state.pressedKeyCodes.has(event.code)) {
                const newPressedKeyCodes = new Set(state.pressedKeyCodes)
                newPressedKeyCodes.delete(event.code)
                const newKeysPressedCounter = Math.max(
                    0,
                    state.keysPressedCounter - 1,
                )
                if (newKeysPressedCounter === 0) {
                    const normalizedKeys = this.normalizeAndSort(
                        state.selectedKeysRef,
                    )
                    const [modifier, key] = normalizedKeys
                    if (
                        normalizedKeys.length === 2 &&
                        shortcutModifiers.includes(modifier) &&
                        !shortcutModifiers.includes(key)
                    ) {
                        try {
                            await this.currentInputs.onSave([modifier, key])
                            if (this.signal.aborted) return
                            this.stopEditing()
                        } catch (error) {
                            this.deps.logger.error('Failed to save shortcut', {
                                error,
                            })
                        }
                    } else {
                        this.setState({
                            selectedKeys: [],
                            selectedKeysRef: [],
                            pressedKeyCodes: newPressedKeyCodes,
                            keysPressedCounter: newKeysPressedCounter,
                        })
                    }
                } else {
                    this.setState({
                        pressedKeyCodes: newPressedKeyCodes,
                        keysPressedCounter: newKeysPressedCounter,
                    })
                }
            }
        }
        this.clickOutsideHandler = (event: MouseEvent) => {
            if (
                this.containerRef &&
                event.target instanceof Node &&
                !this.containerRef.contains(event.target)
            ) {
                this.stopEditing()
            }
        }
        window.addEventListener('keydown', this.keyDownHandler, true)
        window.addEventListener('keyup', this.keyUpHandler, true)
        this.clickTimeoutRef = setTimeout(() => {
            document.addEventListener(
                'mousedown',
                this.clickOutsideHandler!,
                true,
            )
        }, 100)
    }
    private removeEventListeners = () => {
        if (this.keyDownHandler) {
            window.removeEventListener('keydown', this.keyDownHandler, true)
            this.keyDownHandler = null
        }
        if (this.keyUpHandler) {
            window.removeEventListener('keyup', this.keyUpHandler, true)
            this.keyUpHandler = null
        }
        if (this.clickTimeoutRef) {
            clearTimeout(this.clickTimeoutRef)
            this.clickTimeoutRef = null
        }
        if (this.clickOutsideHandler) {
            document.removeEventListener(
                'mousedown',
                this.clickOutsideHandler,
                true,
            )
            this.clickOutsideHandler = null
        }
    }
    handleClick = (e: ShortcutPointerEvent) => {
        e.preventDefault()
        e.stopPropagation()
        if (!this.currentInputs.disabled) {
            this.startEditing()
        }
    }
    handleMouseDown = (e: ShortcutPointerEvent) => {
        if (!this.currentInputs.disabled) {
            e.stopPropagation()
        }
    }
    private convertToSorensenKeycode = (code: string): string | null => {
        const modifierMap: Record<string, string> = {
            MetaLeft: 'Accel',
            MetaRight: 'Accel',
            ControlLeft: 'Control',
            ControlRight: 'Control',
            AltLeft: 'Alt',
            AltRight: 'Alt',
            ShiftLeft: 'Shift',
            ShiftRight: 'Shift',
        }
        if (modifierMap[code]) {
            return modifierMap[code]
        }
        if (code.startsWith('Key')) {
            return code
        }
        if (code.startsWith('Digit')) {
            return code
        }
        if (code.startsWith('Arrow')) {
            return code
        }
        if (code.startsWith('F') && code.length <= 3) {
            return code
        }
        const specialKeys: Record<string, string> = {
            Enter: 'AnyEnter',
            NumpadEnter: 'AnyEnter',
            Space: 'Space',
            Tab: 'Tab',
            Escape: 'Escape',
            Backspace: 'Backspace',
            Delete: 'Delete',
        }
        return specialKeys[code] || null
    }
    private normalizeAndSort = (sorensenKeycodes: string[]): string[] => {
        const modifiers = ['Accel', 'Control', 'Alt', 'Shift']
        const sorted = [
            ...sorensenKeycodes.filter((k) => modifiers.includes(k)),
            ...sorensenKeycodes.filter((k) => !modifiers.includes(k)),
        ]
        return sorted.map((keycode) =>
            this.convertSorensenToNormalized(keycode),
        )
    }
    private convertSorensenToNormalized = (sorensenKeycode: string): string => {
        const modifierMap: Record<string, string> = {
            Accel: 'cmd',
            Control: 'ctrl',
            Alt: 'alt',
            Shift: 'shift',
        }
        if (modifierMap[sorensenKeycode]) {
            return modifierMap[sorensenKeycode]
        }
        if (sorensenKeycode.startsWith('Key')) {
            return sorensenKeycode.substring(3).toLowerCase()
        }
        if (sorensenKeycode.startsWith('Digit')) {
            return sorensenKeycode.substring(5)
        }
        if (sorensenKeycode.startsWith('Arrow')) {
            return sorensenKeycode.substring(5).toLowerCase()
        }
        if (sorensenKeycode.startsWith('F') && sorensenKeycode.length <= 3) {
            return sorensenKeycode.toLowerCase()
        }
        const specialKeys: Record<string, string> = {
            AnyEnter: 'enter',
            Space: 'space',
            Tab: 'tab',
            Escape: 'esc',
            Backspace: 'backspace',
            Delete: 'delete',
        }
        return specialKeys[sorensenKeycode] || sorensenKeycode.toLowerCase()
    }
    formatKeyForDisplay = (key: string): string => {
        const keyMap: Record<string, string> = {
            cmd: '⌘',
            ctrl: '⌃',
            alt: '⌥',
            shift: '⇧',
            enter: '↵',
            space: '␣',
            tab: '⇥',
            esc: '⎋',
            backspace: '⌫',
            delete: '⌦',
            up: '↑',
            down: '↓',
            left: '←',
            right: '→',
        }
        return keyMap[key.toLowerCase()] || key.toUpperCase()
    }
    getDisplayValue = (
        state: KeyboardShortcutInputLogicState,
        value: [string, string],
    ): string => {
        let keysToDisplay: string[]
        if (state.isEditing) {
            keysToDisplay =
                state.selectedKeys.length > 0
                    ? this.normalizeAndSort(state.selectedKeys)
                    : []
        } else {
            keysToDisplay =
                value && value.length === 2 && value[0] && value[1] ? value : []
        }
        if (state.isEditing && keysToDisplay.length === 0) {
            return 'Type Combo'
        }
        if (keysToDisplay.length > 0) {
            return keysToDisplay.map(this.formatKeyForDisplay).join(' + ')
        }
        return 'Click to set shortcut'
    }
}
