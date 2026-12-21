import type { UIServicesDeps } from '@/services/content-script/types'
import { requestFocusedEditorVoiceInput } from '@/ui-scripts/events/editor-voice-input'
import {
    createMobileHotkeyDiagnosticRuntimeId,
    postMobileHotkeyDiagnostic,
} from '@/features/mobile-browser/ui/hotkey-diagnostics'
import { isInsideEditor } from '../utils/editor-detection'
import { convertNormalizedToSorensen } from '../utils/sorensen-conversion'
import type { KeyboardShortcut } from '@app/common/features/users/types'
import type {
    KeyboardShortcutsServiceInterface,
    ShortcutBindingOptions,
    ShortcutTriggerEvent,
} from '../types'

type Sorensen = (typeof import('@sofie-automation/sorensen'))['default']

const loadSorensen = async (): Promise<Sorensen> => {
    const module = await import('@sofie-automation/sorensen')
    const defaultExport = module.default as Sorensen & {
        default?: Sorensen
    }

    return typeof defaultExport.init === 'function'
        ? defaultExport
        : (defaultExport.default as Sorensen)
}

export class SorensenKeyboardShortcutsService implements KeyboardShortcutsServiceInterface {
    private isInitialized = false
    private initializationPromise: Promise<void> | null = null
    private cleanupPromise: Promise<void> | null = null
    private sorensen: Sorensen | null = null
    private pendingBindings = new Map<
        string,
        {
            onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void
            options?: ShortcutBindingOptions
        }
    >()
    private readonly diagnosticsRuntimeId =
        createMobileHotkeyDiagnosticRuntimeId('keyboard-shortcuts')
    private diagnosticBindingSequence = 0

    constructor(private deps: UIServicesDeps) {}

    async initialize(): Promise<void> {
        if (this.isInitialized) {
            return
        }

        if (this.initializationPromise) {
            return this.initializationPromise
        }

        this.initializationPromise = this.initializeSorensen()

        try {
            await this.initializationPromise
        } finally {
            this.initializationPromise = null
        }
    }

    private async initializeSorensen(): Promise<void> {
        const sorensen = await loadSorensen()
        await sorensen.init()
        this.sorensen = sorensen
        this.isInitialized = true

        postMobileHotkeyDiagnostic({
            stage: 'service-initialized',
            runtimeId: this.diagnosticsRuntimeId,
            details: { pendingBindingCount: this.pendingBindings.size },
        })

        for (const [shortcutCombo, binding] of this.pendingBindings.entries()) {
            this.bindWithSorensen(
                shortcutCombo,
                binding.onShortcutTriggered,
                binding.options,
            )
        }

        this.pendingBindings.clear()
    }

    async cleanup(): Promise<void> {
        if (this.cleanupPromise) {
            return this.cleanupPromise
        }

        this.cleanupPromise = this.cleanupInternal()
        try {
            await this.cleanupPromise
        } finally {
            this.cleanupPromise = null
        }
    }

    private async cleanupInternal(): Promise<void> {
        this.pendingBindings.clear()
        await this.initializationPromise?.catch(() => undefined)
        this.initializationPromise = null

        if (!this.isInitialized && !this.sorensen) {
            return
        }

        this.isInitialized = false
        await this.sorensen?.destroy()
        this.sorensen = null
        postMobileHotkeyDiagnostic({
            stage: 'service-cleaned-up',
            runtimeId: this.diagnosticsRuntimeId,
        })
    }

    bindShortcut(
        shortcut: KeyboardShortcut,
        onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void,
        options?: ShortcutBindingOptions,
    ) {
        const shortcutCombos = this.getShortcutCombos(shortcut, options)

        if (!this.isInitialized) {
            for (const shortcutCombo of shortcutCombos) {
                this.pendingBindings.set(shortcutCombo, {
                    onShortcutTriggered,
                    options,
                })
                postMobileHotkeyDiagnostic({
                    stage: 'binding-queued',
                    runtimeId: this.diagnosticsRuntimeId,
                    shortcutCombo,
                })
            }
            return
        }

        for (const shortcutCombo of shortcutCombos) {
            this.bindWithSorensen(shortcutCombo, onShortcutTriggered, options)
        }
    }

    private getShortcutCombos(
        shortcut: KeyboardShortcut,
        options?: ShortcutBindingOptions,
    ): string[] {
        const shortcutCombo = convertNormalizedToSorensen(shortcut)
        if (!shortcutCombo) {
            throw new Error('Invalid shortcut')
        }

        const baseCombo = [shortcutCombo]
        if (
            options?.allowShiftModifier !== true ||
            shortcut.some((part) => part.toLowerCase() === 'shift')
        ) {
            return baseCombo
        }

        return [...baseCombo, `Shift+${shortcutCombo}`]
    }

    private bindWithSorensen(
        shortcutCombo: string,
        onShortcutTriggered?: (event?: ShortcutTriggerEvent) => void,
        options?: ShortcutBindingOptions,
    ) {
        if (!this.sorensen) {
            throw new Error('Keyboard shortcuts service is not initialized')
        }

        this.diagnosticBindingSequence += 1
        const bindingId = `${this.diagnosticsRuntimeId}:binding:${this.diagnosticBindingSequence}`
        postMobileHotkeyDiagnostic({
            stage: 'binding-registered',
            runtimeId: this.diagnosticsRuntimeId,
            bindingId,
            shortcutCombo,
        })

        this.sorensen.bind(
            shortcutCombo,
            (event) => {
                if (!event.isTrusted) {
                    return
                }
                if (
                    options?.allowInsideEditor !== true &&
                    isInsideEditor(event, this.deps.document)
                ) {
                    return
                }
                event.preventDefault()
                if (
                    options?.preferFocusedEditorVoiceInput === true &&
                    requestFocusedEditorVoiceInput(this.deps.document, {
                        cleanup: event.shiftKey,
                        focusedElement: event.target,
                    })
                ) {
                    return
                }
                postMobileHotkeyDiagnostic({
                    stage: 'shortcut-triggered',
                    runtimeId: this.diagnosticsRuntimeId,
                    bindingId,
                    traceId: bindingId,
                    shortcutCombo,
                    details: { shiftKey: event.shiftKey },
                })
                onShortcutTriggered?.({
                    shiftKey: event.shiftKey,
                    diagnosticTraceId: bindingId,
                })
            },
            {
                global: true,
                preventDefaultPartials: false,
            },
        )
    }

    unbindShortcut(
        shortcut: KeyboardShortcut,
        options?: ShortcutBindingOptions,
    ) {
        const shortcutCombos = this.getShortcutCombos(shortcut, options)

        if (!this.isInitialized) {
            for (const shortcutCombo of shortcutCombos) {
                this.pendingBindings.delete(shortcutCombo)
            }
            return
        }

        for (const shortcutCombo of shortcutCombos) {
            this.sorensen?.unbind(shortcutCombo)
        }
    }
}
