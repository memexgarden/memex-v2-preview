import { Logic } from '@app/common/features/core/logic/logic'

const POST_PAINT_FALLBACK_DELAY_MS = 120
const EDITOR_DISPLAY_READY_COUNT = 1

export const scheduleOnNextFrame = (callback: () => void): (() => void) => {
    if (typeof window === 'undefined') {
        callback()
        return () => {}
    }

    const requestFrame =
        window.requestAnimationFrame ??
        ((handler: FrameRequestCallback): number =>
            window.setTimeout(
                () => handler(window.performance?.now() ?? Date.now()),
                0,
            ))
    const cancelFrame =
        window.cancelAnimationFrame ??
        ((handle: number): void => window.clearTimeout(handle))
    const frameHandle = requestFrame(callback)
    return () => cancelFrame(frameHandle)
}

export const scheduleAfterFrame = (callback: () => void): (() => void) => {
    if (typeof window === 'undefined') {
        callback()
        return () => {}
    }

    let isCancelled = false
    let hasRun = false
    let cancelSecondFrame: (() => void) | null = null
    const run = () => {
        if (isCancelled || hasRun) return
        hasRun = true
        window.clearTimeout(fallbackTimeout)
        callback()
    }
    const fallbackTimeout = window.setTimeout(run, POST_PAINT_FALLBACK_DELAY_MS)
    const cancelFirstFrame = scheduleOnNextFrame(() => {
        cancelSecondFrame = scheduleOnNextFrame(run)
    })

    return () => {
        isCancelled = true
        window.clearTimeout(fallbackTimeout)
        cancelFirstFrame()
        cancelSecondFrame?.()
    }
}

export interface AnnotationContentLogicDependencies {
    editable: boolean
    editorLifecycleKey: string
    contentReadinessKey: string
    shouldWaitForReferencedContent: boolean
    hasInlineReferences: boolean
    onAnnotationContentReady?: (readinessKey: string) => void
    onContentReadyForShrinkMeasurement?: () => void
    onShrinkMeasurementPending?: () => void
}

interface AnnotationContentLogicState {
    editorDisplayReadyKey: string
    editorDisplayReadyCount: number
}

export class AnnotationContentLogic extends Logic<
    object & { initialInputs: AnnotationContentLogicDependencies },
    AnnotationContentLogicState
> {
    private measureScopeElement: HTMLDivElement | null = null
    private notifiedAnnotationContentReadyKey: string | null = null
    private notifiedShrinkMeasurementKey: string | null = null
    private cancelEditorPaintWait: (() => void) | null = null
    private cancelContentReadyWait: (() => void) | null = null
    /**
     * References settled while the editor was already shown. The editor
     * follows them in place, so measuring waits until it painted them.
     */
    private isWaitingForSettledReferencePaint = false

    constructor(
        deps: object & { initialInputs: AnnotationContentLogicDependencies },
    ) {
        super({
            deps,
            initialState: {
                editorDisplayReadyKey: '',
                editorDisplayReadyCount: 0,
            },
        })
    }

    get isEditorDisplayReady(): boolean {
        // A note that is not edited renders statically, complete on mount.
        if (!this.currentInputs.editable) {
            return true
        }
        return (
            this.state.editorDisplayReadyKey ===
                this.currentInputs.editorLifecycleKey &&
            this.state.editorDisplayReadyCount >= EDITOR_DISPLAY_READY_COUNT
        )
    }

    protected async onInitialize(): Promise<void> {
        this.applyContentInputs(null)
    }

    protected onInputsChange(
        previous: AnnotationContentLogicDependencies,
    ): void {
        this.applyContentInputs(previous)
    }

    private applyContentInputs(
        oldDeps: Readonly<AnnotationContentLogicDependencies> | null,
    ): void {
        const newDeps = this.currentInputs
        if (oldDeps == null || oldDeps.editable !== newDeps.editable) {
            this.syncBeforeUnloadListener()
        }
        if (
            oldDeps?.shouldWaitForReferencedContent === true &&
            !newDeps.shouldWaitForReferencedContent &&
            this.isEditorDisplayReady
        ) {
            this.isWaitingForSettledReferencePaint = true
        }
        if (
            oldDeps == null ||
            oldDeps.editorLifecycleKey !== newDeps.editorLifecycleKey ||
            oldDeps.contentReadinessKey !== newDeps.contentReadinessKey ||
            oldDeps.shouldWaitForReferencedContent !==
                newDeps.shouldWaitForReferencedContent ||
            oldDeps.hasInlineReferences !== newDeps.hasInlineReferences ||
            oldDeps.onAnnotationContentReady !==
                newDeps.onAnnotationContentReady ||
            oldDeps.onContentReadyForShrinkMeasurement !==
                newDeps.onContentReadyForShrinkMeasurement ||
            oldDeps.onShrinkMeasurementPending !==
                newDeps.onShrinkMeasurementPending
        ) {
            this.syncReadiness()
        }
    }

    setMeasureScopeElement = (element: HTMLDivElement | null): void => {
        this.measureScopeElement = element
        this.syncReadiness()
    }

    handleEditorInitialDisplayReady = (): void => {
        const nextCount =
            this.state.editorDisplayReadyKey ===
            this.currentInputs.editorLifecycleKey
                ? Math.min(
                      this.state.editorDisplayReadyCount + 1,
                      EDITOR_DISPLAY_READY_COUNT,
                  )
                : 1
        this.setState({
            editorDisplayReadyKey: this.currentInputs.editorLifecycleKey,
            editorDisplayReadyCount: nextCount,
        })
        this.syncReadiness()
    }

    private disposeContent(): void {
        window.removeEventListener('beforeunload', this.handleBeforeUnload)
        this.clearReadinessTasks()
    }

    protected async onCleanup(): Promise<void> {
        this.disposeContent()
        this.measureScopeElement = null
    }

    private syncBeforeUnloadListener(): void {
        window.removeEventListener('beforeunload', this.handleBeforeUnload)
        if (this.currentInputs.editable) {
            window.addEventListener('beforeunload', this.handleBeforeUnload)
        }
    }

    private syncReadiness(): void {
        this.clearReadinessTasks()
        if (this.currentInputs.shouldWaitForReferencedContent) {
            this.currentInputs.onShrinkMeasurementPending?.()
            return
        }
        if (!this.isEditorDisplayReady) {
            this.currentInputs.onShrinkMeasurementPending?.()
            this.startEditorPaintWait()
            return
        }
        if (this.isWaitingForSettledReferencePaint) {
            this.currentInputs.onShrinkMeasurementPending?.()
            this.cancelEditorPaintWait = scheduleAfterFrame(() => {
                this.isWaitingForSettledReferencePaint = false
                this.syncReadiness()
            })
            return
        }
        if (
            this.currentInputs.onContentReadyForShrinkMeasurement == null &&
            this.currentInputs.onAnnotationContentReady == null
        ) {
            return
        }
        if (!this.measureScopeElement) {
            this.notifyAnnotationContentReady()
            this.notifyContentReadyForShrinkMeasurement()
            return
        }
        if (this.currentInputs.hasInlineReferences) {
            this.currentInputs.onShrinkMeasurementPending?.()
        }
        if (this.currentInputs.onAnnotationContentReady) {
            this.cancelContentReadyWait = scheduleAfterFrame(() =>
                this.notifyAnnotationContentReady(),
            )
        }
        this.notifyContentReadyForShrinkMeasurement()
    }

    private startEditorPaintWait(): void {
        let isCancelled = false
        let frameCount = 0
        let cancelFrame: (() => void) | null = null
        const waitForPaint = () => {
            if (isCancelled) return
            frameCount += 1
            if (frameCount >= 6) {
                this.cancelContentReadyWait = scheduleAfterFrame(() =>
                    this.notifyAnnotationContentReady(),
                )
                this.notifyContentReadyForShrinkMeasurement()
                return
            }
            cancelFrame = scheduleOnNextFrame(waitForPaint)
        }
        cancelFrame = scheduleOnNextFrame(waitForPaint)
        this.cancelEditorPaintWait = () => {
            isCancelled = true
            cancelFrame?.()
        }
    }

    private clearReadinessTasks(): void {
        this.cancelEditorPaintWait?.()
        this.cancelEditorPaintWait = null
        this.cancelContentReadyWait?.()
        this.cancelContentReadyWait = null
    }

    private notifyAnnotationContentReady(): void {
        if (
            this.notifiedAnnotationContentReadyKey ===
            this.currentInputs.contentReadinessKey
        ) {
            return
        }
        this.notifiedAnnotationContentReadyKey =
            this.currentInputs.contentReadinessKey
        this.currentInputs.onAnnotationContentReady?.(
            this.currentInputs.contentReadinessKey,
        )
    }

    private notifyContentReadyForShrinkMeasurement(): void {
        if (
            this.notifiedShrinkMeasurementKey ===
            this.currentInputs.contentReadinessKey
        ) {
            return
        }
        this.notifiedShrinkMeasurementKey =
            this.currentInputs.contentReadinessKey
        this.currentInputs.onContentReadyForShrinkMeasurement?.()
    }

    private handleBeforeUnload = (event: BeforeUnloadEvent): void => {
        event.preventDefault()
        event.returnValue = ''
    }
}
