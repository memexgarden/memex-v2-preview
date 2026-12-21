import type { DashboardImportProgressModel } from '../import-progress-model'

const isEditableKeyboardShortcutTarget = (
    target: EventTarget | null,
): boolean =>
    target instanceof Element &&
    (target.closest(
        'input, textarea, select, [contenteditable="true"], [contenteditable=""]',
    ) != null ||
        (target instanceof HTMLElement && target.isContentEditable))

const getKeyboardShortcutNumberIndex = (
    event: KeyboardEvent,
): number | null => {
    const keyNumber = Number(event.key)
    if (Number.isInteger(keyNumber) && keyNumber >= 1 && keyNumber <= 9) {
        return keyNumber - 1
    }
    const codeMatch = /^Digit([1-9])$/.exec(event.code)
    return codeMatch ? Number(codeMatch[1]) - 1 : null
}

export class AddContentShortcutController<TAction extends string> {
    private addContentMenuShortcutListenerInstalled = false
    private addContentShortcutListenerInstalled = false

    constructor(
        private readonly options: {
            actions: readonly TAction[]
            isAddContentMenuOpen: () => boolean
            canUseAddContentShortcuts: () => boolean
            getDashboardImportProgress: () => DashboardImportProgressModel | null
            selectAddContentMenuAction: (action: TAction) => void
            triggerAddContentButton: (
                progress: DashboardImportProgressModel | null,
            ) => void
        },
    ) {}

    sync = (): void => {
        const enabled = this.options.canUseAddContentShortcuts()
        const shouldListenForNumbers =
            this.options.isAddContentMenuOpen() || enabled
        if (
            shouldListenForNumbers !==
            this.addContentMenuShortcutListenerInstalled
        ) {
            this.addContentMenuShortcutListenerInstalled =
                shouldListenForNumbers
            if (shouldListenForNumbers) {
                document.addEventListener(
                    'keydown',
                    this.handleAddContentMenuKeyDown,
                )
            } else {
                document.removeEventListener(
                    'keydown',
                    this.handleAddContentMenuKeyDown,
                )
            }
        }
        if (enabled !== this.addContentShortcutListenerInstalled) {
            this.addContentShortcutListenerInstalled = enabled
            if (enabled) {
                document.addEventListener(
                    'keydown',
                    this.handleAddContentShortcut,
                )
            } else {
                document.removeEventListener(
                    'keydown',
                    this.handleAddContentShortcut,
                )
            }
        }
    }

    disconnect = (): void => {
        if (this.addContentMenuShortcutListenerInstalled) {
            document.removeEventListener(
                'keydown',
                this.handleAddContentMenuKeyDown,
            )
        }
        if (this.addContentShortcutListenerInstalled) {
            document.removeEventListener(
                'keydown',
                this.handleAddContentShortcut,
            )
        }
        this.addContentMenuShortcutListenerInstalled = false
        this.addContentShortcutListenerInstalled = false
    }

    private handleAddContentMenuKeyDown = (event: KeyboardEvent): void => {
        const shouldHandleMenuNumber =
            this.options.isAddContentMenuOpen() &&
            !event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey
        const shouldHandleDirectNumber =
            this.options.canUseAddContentShortcuts() &&
            event.altKey &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.shiftKey
        if (
            event.defaultPrevented ||
            (!shouldHandleMenuNumber && !shouldHandleDirectNumber) ||
            isEditableKeyboardShortcutTarget(event.target)
        ) {
            return
        }
        const itemIndex = getKeyboardShortcutNumberIndex(event)
        const action =
            itemIndex == null ? undefined : this.options.actions[itemIndex]
        if (!action) {
            return
        }
        event.preventDefault()
        this.options.selectAddContentMenuAction(action)
    }

    private handleAddContentShortcut = (event: KeyboardEvent): void => {
        if (
            !this.options.canUseAddContentShortcuts() ||
            event.defaultPrevented ||
            !event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            isEditableKeyboardShortcutTarget(event.target)
        ) {
            return
        }
        const key = event.key.toLowerCase()
        if (event.code !== 'KeyN' && key !== 'n') {
            return
        }
        event.preventDefault()
        this.options.triggerAddContentButton(
            this.options.getDashboardImportProgress(),
        )
    }
}
