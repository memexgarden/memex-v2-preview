import type { JSONContent } from '@tiptap/react'
import { Logic } from '@app/common/features/core/logic/logic'
import type { ExternalReferenceSearchRequest } from '@/features/editor/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { AIChatComposerEvent } from '../types'
import type {
    AIChatComposerProps,
    QueuedFollowUpMessage,
} from './ai-chat-logic'
import { preloadThreadTimeline } from './timeline/thread-timeline-loader'
import { getFavoriteModelHotkeyIndex } from './ai-chat-model-selector-dropdown-logic'

export type AIChatComposerActionProps = {
    onReferenceSearchStateChange?: (
        request: ExternalReferenceSearchRequest | null,
    ) => void
    onSearchToggle?: (isOpen: boolean) => void
    onStop?: () => void
    queuedFollowUpMessages?: QueuedFollowUpMessage[]
    steeringQueuedFollowUpId?: string | null
    editingQueuedFollowUpId?: string | null
    sendsDuringRun?: boolean
    runCanSteer?: boolean
    onAlternateSend?: () => void
    onSteerQueuedFollowUpMessage?: (messageId: string) => void
    onEditLatestQueuedFollowUpMessage?: () => boolean
    /** Alt+1 to Alt+9 pick that favourite model; true when one was picked. */
    onSelectFavoriteModel?: (index: number) => boolean
}

// Ported from T3 Code bb18f08c (MIT, see ./t3code.LICENSE):
// ComposerPrimaryActions.tsx STOP_PENDING_MAX_MS and useStopPhase, and the
// `thread.steerQueuedMessage`, `thread.editQueuedMessage` and
// `composer.sendAlternate` key bindings in packages/shared/src/keybindings.ts.
const STOP_PENDING_MAX_MS = 10_000
const isMacPlatform = (platform: string) =>
    /Mac|iPhone|iPad|iPod/.test(platform)

export type AIChatComposerInputs = {
    composer: AIChatComposerProps & AIChatComposerActionProps
    isOpenRouterKeyManagerOpen: boolean
    updateComposer: (composer: AIChatComposerProps) => void
    confirmComposer: (editorId: string) => void
    closeModelDropdown: (editorId: string) => void
    activateComposer: (editorId: string) => void
    changeComposerContent: (editorId: string, content: JSONContent) => void
}

/**
 * The footer buttons that the tag picker and model menu anchor to, and whether
 * the model picker overlay has opened, which keeps it mounted from then on.
 */
export type AIChatComposerState = {
    addTagButtonElement: HTMLButtonElement | null
    modelSelectorButtonElement: HTMLButtonElement | null
    hasOpenedOpenRouterKeyManager: boolean
    /** Mod is held: the send button shows the alternate action. */
    alternateModifierHeld: boolean
    /** Stop was pressed and the reply has not ended yet. */
    stopPending: boolean
    alternateModifierLabel: string
    /** The alternate send shortcut T3 Code names: Mod+Enter. */
    alternateShortcutLabel: string
}

/**
 * Hands one chat composer's props to the chat Logic that owns the composers,
 * after the first commit and after each commit that changes them, and runs
 * the composer's own actions.
 */
type AIChatComposerDependencies = {
    initialInputs: AIChatComposerInputs
    errorHandling: ExtUIContextType['bgModules']['errorHandling']
    composerEvents: Pick<EventEmitter<AIChatComposerEvent>, 'listen'>
}

export class AIChatComposerLogic extends Logic<
    AIChatComposerDependencies,
    AIChatComposerState
> {
    private stopPendingTimer: ReturnType<typeof setTimeout> | null = null

    constructor(deps: AIChatComposerDependencies) {
        const isMac = isMacPlatform(globalThis.navigator?.platform ?? '')
        super({
            deps,
            initialState: {
                addTagButtonElement: null,
                modelSelectorButtonElement: null,
                hasOpenedOpenRouterKeyManager: false,
                alternateModifierHeld: false,
                stopPending: false,
                alternateModifierLabel: isMac ? '⌘' : 'Ctrl',
                alternateShortcutLabel: isMac ? '⌘Enter' : 'Ctrl+Enter',
            },
        })
    }

    private get isMac(): boolean {
        return isMacPlatform(globalThis.navigator?.platform ?? '')
    }

    setAddTagButtonElement(element: HTMLButtonElement | null): void {
        if (element === this.state.addTagButtonElement) return
        this.setState({ addTagButtonElement: element })
    }

    setModelSelectorButtonElement(element: HTMLButtonElement | null): void {
        if (element === this.state.modelSelectorButtonElement) return
        this.setState({ modelSelectorButtonElement: element })
    }

    protected async onInitialize(): Promise<void> {
        this.listen(this.deps.composerEvents, (event) => {
            if (event.editorId === this.currentInputs.composer.editorId) {
                this.noteOpenRouterKeyManagerOpened()
            }
        })
        this.updateComposer()
        this.observeAlternateModifier()
        this.registerCleanup(() => this.clearStopPendingTimer())
        if (this.currentInputs.isOpenRouterKeyManagerOpen) {
            this.noteOpenRouterKeyManagerOpened()
        }
    }

    /**
     * Keeps the model picker overlay mounted once it has opened, so closing it
     * keeps the overlay's own sort and key manager state, as before it was
     * mounted on demand.
     */
    private noteOpenRouterKeyManagerOpened(): void {
        if (!this.state.hasOpenedOpenRouterKeyManager) {
            this.setState({ hasOpenedOpenRouterKeyManager: true })
        }
    }

    protected onInputsChange(previous: AIChatComposerInputs): void {
        this.updateComposer()
        if (this.currentInputs.isOpenRouterKeyManagerOpen) {
            this.noteOpenRouterKeyManagerOpened()
        }
        // A new reply gets a Stop button that works again.
        if (
            previous.composer.isRunning === true &&
            this.currentInputs.composer.isRunning !== true
        ) {
            this.setStopPending(false)
        }
    }

    /**
     * T3 Code's send button shows the alternate action while Mod is held, so
     * the window's key state is tracked for as long as the composer lives.
     */
    private observeAlternateModifier(): void {
        const ownerWindow = globalThis.window
        if (!ownerWindow) return
        const update = (event: { metaKey: boolean; ctrlKey: boolean }) => {
            const held = this.isMac ? event.metaKey : event.ctrlKey
            if (held !== this.state.alternateModifierHeld) {
                this.setState({ alternateModifierHeld: held })
            }
        }
        const release = () => {
            if (this.state.alternateModifierHeld) {
                this.setState({ alternateModifierHeld: false })
            }
        }
        ownerWindow.addEventListener('keydown', update, true)
        ownerWindow.addEventListener('keyup', update, true)
        ownerWindow.addEventListener('blur', release)
        this.registerCleanup(() => {
            ownerWindow.removeEventListener('keydown', update, true)
            ownerWindow.removeEventListener('keyup', update, true)
            ownerWindow.removeEventListener('blur', release)
        })
    }

    private clearStopPendingTimer(): void {
        if (this.stopPendingTimer != null) {
            clearTimeout(this.stopPendingTimer)
            this.stopPendingTimer = null
        }
    }

    private setStopPending(pending: boolean): void {
        this.clearStopPendingTimer()
        if (pending) {
            // An unsettled stop enables the button again after a while.
            this.stopPendingTimer = setTimeout(
                () => this.setStopPending(false),
                STOP_PENDING_MAX_MS,
            )
        }
        if (pending !== this.state.stopPending) {
            this.setState({ stopPending: pending })
        }
    }

    /** Stop: disabled until the reply ends, as in T3 Code. */
    stop(): void {
        if (this.state.stopPending) return
        this.setStopPending(true)
        this.currentInputs.composer.onStop?.()
    }

    /**
     * The send button. Editing a queued message, it saves the edit; while a
     * reply streams, a Mod-click does the alternate send (T3 Code's
     * ComposerPrimaryActions handleSubmitMessage).
     */
    submit(event: { metaKey: boolean; ctrlKey: boolean }): void {
        const { confirmComposer, composer } = this.currentInputs
        const alternate = this.isMac ? event.metaKey : event.ctrlKey
        if (
            composer.editingQueuedFollowUpId == null &&
            composer.sendsDuringRun === true &&
            alternate
        ) {
            composer.onAlternateSend?.()
            return
        }
        confirmComposer(composer.editorId)
    }

    /**
     * T3 Code's composer chords, read before the editor handles the key:
     * - Mod+Shift+Enter, or Ctrl+Enter (off Apple platforms only with an
     *   empty composer), sends the first queued message into the reply;
     * - Mod+Enter with a draft while a reply streams is the alternate send;
     * - Alt+ArrowUp with the caret at the start edits the last queued message.
     */
    handleKeyDownCapture(event: {
        nativeEvent: { isComposing: boolean; keyCode: number }
        metaKey: boolean
        ctrlKey: boolean
        altKey: boolean
        shiftKey: boolean
        code: string
        key: string
        repeat: boolean
        target: EventTarget
        preventDefault: () => void
        stopPropagation: () => void
    }): void {
        const { composer } = this.currentInputs
        const native = event.nativeEvent
        if (native.isComposing || native.keyCode === 229) return
        const isMac = this.isMac
        const mod = isMac ? event.metaKey : event.ctrlKey
        const queued = composer.queuedFollowUpMessages ?? []
        const editing = composer.editingQueuedFollowUpId != null

        const favoriteIndex = getFavoriteModelHotkeyIndex(event)
        if (favoriteIndex != null) {
            // Also reached from the open model picker, which is portaled
            // inside the composer's React tree; picking closes it.
            if (composer.onSelectFavoriteModel?.(favoriteIndex) === true) {
                event.preventDefault()
                event.stopPropagation()
                this.currentInputs.closeModelDropdown(composer.editorId)
            }
            return
        }

        if (
            event.key === 'ArrowUp' &&
            event.altKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            !event.shiftKey
        ) {
            if (
                queued.length > 0 &&
                !editing &&
                isCaretAtStart(event.target) &&
                (event.repeat ||
                    composer.onEditLatestQueuedFollowUpMessage?.() === true)
            ) {
                event.preventDefault()
                event.stopPropagation()
            }
            return
        }

        if (event.key !== 'Enter' || event.altKey) return
        // The follow-up draft composer reports isRunning only while empty;
        // an edit owns the composer, so it is never empty for these chords.
        const composerEmpty = composer.isRunning === true && !editing
        const steersQueuedHead =
            queued.length > 0 &&
            ((mod && event.shiftKey) ||
                (event.ctrlKey &&
                    !event.metaKey &&
                    !event.shiftKey &&
                    (isMac || composerEmpty)))
        if (steersQueuedHead) {
            event.preventDefault()
            event.stopPropagation()
            // Kept whenever a queued head exists, even if it cannot be sent
            // now, so the chord never falls through to sending the draft.
            if (
                !event.repeat &&
                composer.runCanSteer === true &&
                composer.steeringQueuedFollowUpId == null &&
                composer.editingQueuedFollowUpId !== queued[0].id
            ) {
                composer.onSteerQueuedFollowUpMessage?.(queued[0].id)
            }
            return
        }
        if (
            mod &&
            !event.shiftKey &&
            !editing &&
            composer.sendsDuringRun === true &&
            !composerEmpty
        ) {
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat) composer.onAlternateSend?.()
        }
    }

    private updateComposer(): void {
        this.currentInputs.updateComposer(this.currentInputs.composer)
    }

    /**
     * Focusing or typing starts loading the thread timeline, so sending the
     * first message does not wait for its code.
     */
    handleFocus(): void {
        const { activateComposer, composer } = this.currentInputs
        activateComposer(composer.editorId)
        preloadThreadTimeline(this.deps.errorHandling)
    }

    handleContentChanged(content: JSONContent): void {
        const { changeComposerContent, composer } = this.currentInputs
        changeComposerContent(composer.editorId, content)
        preloadThreadTimeline(this.deps.errorHandling)
    }

    /** Opens the host's reference search, or the composer's own one. */
    openReferenceSearch(): void {
        const { composer } = this.currentInputs
        if (composer.onReferenceSearchStateChange != null) {
            composer.onReferenceSearchStateChange({
                editorId: composer.editorId,
                onClose: () =>
                    this.currentInputs.composer.onReferenceSearchStateChange?.(
                        null,
                    ),
            })
            return
        }

        composer.onSearchToggle?.(true)
    }
}

/**
 * T3 Code's ChatComposerHandle.isCaretAtStart: a collapsed selection with no
 * text before it in the editor.
 */
function isCaretAtStart(target: EventTarget): boolean {
    if (!(target instanceof HTMLElement) || !target.isContentEditable) {
        return false
    }
    const root = target.getRootNode() as Document | ShadowRoot
    const selection =
        'getSelection' in root && typeof root.getSelection === 'function'
            ? root.getSelection()
            : target.ownerDocument.getSelection()
    if (!selection || !selection.isCollapsed || !selection.anchorNode) {
        return false
    }
    if (!target.contains(selection.anchorNode)) return false
    const range = target.ownerDocument.createRange()
    range.setStart(target, 0)
    range.setEnd(selection.anchorNode, selection.anchorOffset)
    return range.toString().length === 0
}
