import type {
    BoundingBox,
    ObservedElement,
    Point,
    SurfaceLocator,
    UiE2eSurface,
} from '../contracts/index.js'

export type BrowserSurface = Extract<UiE2eSurface, 'web' | 'extension'>

export type DriverContextKind =
    | 'web_page'
    | 'embedded_frame'
    | 'host_page'
    | 'extension_page'
    | 'native_app'
    | 'mobile_webview'

export interface DriverContextEvidence {
    surface: UiE2eSurface
    kind: DriverContextKind
    id: string
    url: string
}

export interface ChosenLocatorEvidence {
    locator: SurfaceLocator
    priority: number
    description: string
    rationale: string
}

export interface ResolvedTargetEvidence {
    targetRef: string
    bindingEntryId: string
    chosenLocator: ChosenLocatorEvidence
    element: ObservedElement
    boundingBox?: BoundingBox
    actionPoint?: Point
    context: DriverContextEvidence
    timestamp: string
}

export type TargetActionKind =
    | 'activate'
    | 'fill'
    | 'upload'
    | 'select_text'
    | 'select'

export interface TargetActionEvidence extends ResolvedTargetEvidence {
    action: TargetActionKind
    beforeArtifactRef?: string
    afterArtifactRef?: string
}

export interface ActionArtifactHookInput {
    phase: 'before' | 'after'
    action: TargetActionKind
    target: ResolvedTargetEvidence
}

export interface DriverArtifactHooks {
    capture(input: ActionArtifactHookInput): Promise<string | undefined>
}

export type ObservableCondition =
    | {
          type: 'target_visible' | 'target_hidden' | 'target_enabled'
          targetRef: string
      }
    | {
          type: 'url'
          value: string | RegExp
      }
    | {
          type: 'title'
          value: string | RegExp
      }
    | {
          type: 'text_visible'
          value: string
          exact?: boolean
      }

export interface DriverDiagnostic {
    type: 'console_error' | 'page_error' | 'failed_request'
    message: string
    url?: string
    timestamp: string
    contextId: string
}

export interface InspectedElement extends ObservedElement {
    disabled: boolean
    visible: boolean
}

export interface SurfaceInspection {
    context: DriverContextEvidence
    title: string
    elements: InspectedElement[]
    diagnostics: DriverDiagnostic[]
    timestamp: string
}

export interface AccessibilityObservation {
    targetRef: string
    role?: string
    name?: string
    state: Record<string, boolean | string | number | null>
    focused: boolean
    keyboardOperable: boolean
    inViewport: boolean
    context: DriverContextEvidence
    observedAt: string
}

export interface ScreenshotEvidence {
    path: string
    context: DriverContextEvidence
    timestamp: string
}

export interface TraceEvidence {
    path?: string
    stoppedAt: string
}

export interface DriverCheckpoint {
    checkpointId: string
    inspection: SurfaceInspection
    screenshot?: ScreenshotEvidence
    capturedAt: string
}

export interface CheckpointOptions {
    screenshotPath?: string
    fullPage?: boolean
}

export interface WaitForOptions {
    timeoutMs?: number
}

export interface AuthSessionStorageState {
    key: string
    value: string
    subject: string
}

export interface SurfaceDriver {
    readonly surface: UiE2eSurface

    navigate(destination: string): Promise<void>
    openExternalUrl?(destination: string, applicationId?: string): Promise<void>
    activate(targetRef: string): Promise<TargetActionEvidence>
    fill(targetRef: string, value: string): Promise<TargetActionEvidence>
    upload?(targetRef: string, filePath: string): Promise<TargetActionEvidence>
    selectText?(targetRef: string, text: string): Promise<TargetActionEvidence>
    select(targetRef: string, option: string): Promise<TargetActionEvidence>
    waitFor(
        condition: ObservableCondition,
        options?: WaitForOptions,
    ): Promise<void>
    checkpoint(
        checkpointId: string,
        options?: CheckpointOptions,
    ): Promise<DriverCheckpoint>
    inspect(): Promise<SurfaceInspection>
    observeAccessibility?(targetRef: string): Promise<AccessibilityObservation>
    screenshot(path: string, fullPage?: boolean): Promise<ScreenshotEvidence>
    startTrace(): Promise<void>
    stopTrace(path?: string): Promise<TraceEvidence>
    switchContext(contextId: string): Promise<DriverContextEvidence>
    installAuthSession?(state: AuthSessionStorageState): Promise<void>
    trackAuthSessionSubject?(subject: string): Promise<void>
    hasAuthSession?(): Promise<boolean>
    cleanup(): Promise<void>
}

export interface BindingAttempt {
    locator: SurfaceLocator
    count?: number
    reason: string
}

export class BindingDefectError extends Error {
    readonly result = 'binding_defect' as const

    constructor(
        message: string,
        readonly targetRef: string,
        readonly attempts: readonly BindingAttempt[],
    ) {
        super(message)
        this.name = 'BindingDefectError'
    }
}
