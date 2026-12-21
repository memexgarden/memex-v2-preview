import type { AIModelSelection } from '@app/common/features/entitlements/types'
import type { Content } from '@tiptap/react'
import type { MemexEditorRef } from '@/features/editor/types'
import type { ExtUIContextType } from '@/ui-scripts/types'
import {
    VoiceCaptureBusyError,
    type VoiceCaptureServiceInterface,
} from '../../services/voice-capture-service'
import { Logic } from '@app/common/features/core/logic/logic'
import { convertMarkdownToEditorContent } from '@app/common/features/ai-chat/utils/markdown-to-editor-content'
import { blobToBase64 } from '@/utils/blob-utils.browser'
import { generateUUID } from '@app/common/utils/generate-uuid'
import type { GlobalUIReader } from '@/features/global-ui-state/types'
const VOICE_WAVEFORM_MAX_SAMPLES = 360
const VOICE_WAVEFORM_SAMPLE_INTERVAL_MS = 80
export type EditorVoiceInputAction = 'stop' | 'rewrite' | 'send'
export type EditorVoiceInputProcessingStage =
    | 'transcribing'
    | 'transcribing-and-cleaning'
export interface EditorVoiceInputLogicState {
    isRecording: boolean
    isExpanded: boolean
    samples: number[]
    durationMs: number
    processingStage: EditorVoiceInputProcessingStage | null
    error: string | null
    isDisabled: boolean
}
export interface EditorVoiceInputController {
    startRecording: () => Promise<void>
    stopRecording: (action: EditorVoiceInputAction) => Promise<void>
    cancelRecording: () => Promise<void>
    dismissError: () => void
}
export interface EditorVoiceInputLogicInputs {
    editorRef?: { current: MemexEditorRef | null }
    modelSelection: AIModelSelection
    disabled?: boolean
    onSend?: (userActionId: string) => void
    onTranscription?: (
        result: {
            userActionId: string
            text: string
        },
        action: EditorVoiceInputAction,
    ) => void
    voiceCaptureService: VoiceCaptureServiceInterface
    mediaTranscription: ExtUIContextType['bgModules']['mediaTranscription']
    browserFile: ExtUIContextType['services']['browserFile']
    globalReader: Pick<
        GlobalUIReader,
        'handleAIProviderConnectionRequiredError'
    >
    bgModules: Pick<ExtUIContextType['bgModules'], 'errorHandling'>
}
export type EditorVoiceInputLogicDependencies = Pick<
    EditorVoiceInputLogicInputs,
    'globalReader' | 'bgModules'
>
export type EditorVoiceInputLogicProps = Omit<
    EditorVoiceInputLogicInputs,
    keyof EditorVoiceInputLogicDependencies
>
export class EditorVoiceInputLogic
    extends Logic<
        EditorVoiceInputLogicDependencies & {
            initialInputs: EditorVoiceInputLogicProps
        },
        EditorVoiceInputLogicState
    >
    implements EditorVoiceInputController
{
    // Owners that create this Logic without a hook set these inputs directly.
    private composerInputs: Readonly<EditorVoiceInputLogicProps> | null = null

    private selectedTextAtRecordingStart: string | undefined
    private recordingResources: VoiceCaptureServiceInterface | undefined
    private recordingStart: AbortController | undefined
    constructor(
        deps: EditorVoiceInputLogicDependencies & {
            initialInputs: EditorVoiceInputLogicProps
        },
    ) {
        const props = deps.initialInputs
        super({
            deps,
            initialState: {
                isRecording: false,
                isExpanded: false,
                samples: [],
                durationMs: 0,
                processingStage: null,
                error: null,
                isDisabled: props.disabled === true,
            },
        })
    }
    private get viewInputs(): Readonly<EditorVoiceInputLogicProps> {
        return this.composerInputs ?? this.currentInputs
    }
    protected onInputsChange(): void {
        this.updateDisabledState()
    }
    applyComposerInputs(inputs: EditorVoiceInputLogicProps): void {
        if (this.signal.aborted) return
        this.composerInputs = inputs
        this.updateDisabledState()
    }
    private updateDisabledState(): void {
        const isDisabled =
            this.viewInputs.disabled === true ||
            this.state.processingStage != null
        if (this.state.isDisabled !== isDisabled) {
            this.setState({
                isDisabled,
            })
        }
    }
    protected async onCleanup(): Promise<void> {
        this.releaseRecordingResources()
    }
    startRecording = async (): Promise<void> => {
        if (
            this.viewInputs.disabled === true ||
            this.state.isRecording ||
            this.state.processingStage != null ||
            this.recordingStart != null
        ) {
            return
        }
        const recordingResources = this.viewInputs.voiceCaptureService
        if (
            !recordingResources.hasMicrophoneAccess() ||
            !recordingResources.hasRecordingSupport()
        ) {
            this.setState({
                error: 'Audio recording is unavailable in this browser.',
                isExpanded: true,
            })
            return
        }
        const start = new AbortController()
        this.recordingStart = start
        try {
            const selectedText = this.viewInputs.editorRef?.current
                ?.getSelectedText()
                .trim()
            this.selectedTextAtRecordingStart = selectedText || undefined
            this.setState({
                samples: [],
                durationMs: 0,
            })
            await recordingResources.start({
                signal: start.signal,
                sampleIntervalMs: VOICE_WAVEFORM_SAMPLE_INTERVAL_MS,
                onSample: ({ amplitude, durationMs }) => {
                    if (start.signal.aborted) return
                    this.setState({
                        samples: [
                            ...this.state.samples.slice(
                                -(VOICE_WAVEFORM_MAX_SAMPLES - 1),
                            ),
                            amplitude,
                        ],
                        durationMs,
                    })
                },
            })
            if (start.signal.aborted || this.signal.aborted) {
                recordingResources.release()
                return
            }
            this.recordingResources = recordingResources
            this.setState({
                error: null,
                isRecording: true,
                isExpanded: true,
            })
        } catch (recordingError) {
            if (start.signal.aborted || this.signal.aborted) return
            if (!(recordingError instanceof VoiceCaptureBusyError)) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: recordingError,
                    options: {
                        context: 'voice-input:start-recording',
                        errorClass: 'red',
                    },
                })
            }
            this.setState({
                error:
                    recordingError instanceof Error
                        ? recordingError.message
                        : 'Unable to start recording.',
                isExpanded: true,
            })
        } finally {
            this.recordingStart = undefined
        }
    }
    stopRecording = async (action: EditorVoiceInputAction): Promise<void> => {
        const resources = this.recordingResources
        if (!this.state.isRecording || resources == null) {
            return
        }
        this.setState({
            isRecording: false,
            samples: [],
            durationMs: 0,
        })
        let processingPlaceholderId: string | null = null
        try {
            const cleanup = action !== 'stop'
            const userActionId = generateUUID()
            const selectedText =
                action === 'rewrite'
                    ? this.selectedTextAtRecordingStart
                    : undefined
            if (this.viewInputs.onTranscription == null) {
                processingPlaceholderId = `voice-processing-${userActionId}`
                const didInsertPlaceholder =
                    this.viewInputs.editorRef?.current?.insertVoiceProcessingPlaceholder(
                        {
                            id: processingPlaceholderId,
                            label:
                                action === 'rewrite'
                                    ? 'Rewriting…'
                                    : 'Transcribing…',
                        },
                    ) === true
                if (!didInsertPlaceholder) {
                    throw new Error(
                        'Unable to place the voice processing indicator.',
                    )
                }
            }
            this.setState({
                processingStage: cleanup
                    ? 'transcribing-and-cleaning'
                    : 'transcribing',
                isExpanded: true,
                isDisabled: true,
            })
            const audio = await resources.stop()
            const result =
                await this.viewInputs.mediaTranscription.processVoiceInput({
                    userActionId,
                    modelSelection: this.viewInputs.modelSelection,
                    audioBase64: await blobToBase64(
                        audio,
                        this.viewInputs.browserFile,
                    ),
                    mimeType: audio.type || 'audio/webm',
                    cleanup,
                    selectedText,
                })
            if (this.viewInputs.onTranscription != null) {
                this.viewInputs.onTranscription(
                    {
                        userActionId,
                        text: result.text,
                    },
                    action,
                )
            } else {
                if (processingPlaceholderId == null) {
                    throw new Error(
                        'Voice processing indicator is unavailable.',
                    )
                }
                const markdownContent =
                    action === 'rewrite'
                        ? convertMarkdownToEditorContent(result.text)
                        : null
                const processedContent: Content =
                    markdownContent?.length === 1 &&
                    markdownContent[0].type === 'paragraph'
                        ? (markdownContent[0].content ?? [])
                        : (markdownContent ?? {
                              type: 'text',
                              text: result.text,
                          })
                const didReplacePlaceholder =
                    this.viewInputs.editorRef?.current?.replaceVoiceProcessingPlaceholder(
                        processingPlaceholderId,
                        processedContent,
                    ) === true
                if (!didReplacePlaceholder) {
                    throw new Error(
                        'Unable to insert the processed voice text.',
                    )
                }
                processingPlaceholderId = null
            }
            if (action === 'send') {
                requestAnimationFrame(() => {
                    this.viewInputs.onSend?.(userActionId)
                })
            }
        } catch (processingError) {
            const wasConnectionError =
                this.deps.globalReader.handleAIProviderConnectionRequiredError(
                    processingError,
                )
            if (!wasConnectionError) {
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error: processingError,
                    options: {
                        context: 'voice-input:process-recording',
                        errorClass: 'red',
                    },
                })
            }
            this.setState({
                error: wasConnectionError
                    ? null
                    : processingError instanceof Error
                      ? processingError.message
                      : 'Voice processing failed.',
                isExpanded: !wasConnectionError,
            })
        } finally {
            if (processingPlaceholderId != null) {
                this.viewInputs.editorRef?.current?.removeVoiceProcessingPlaceholder(
                    processingPlaceholderId,
                )
            }
            this.releaseRecordingResources()
            this.selectedTextAtRecordingStart = undefined
            const error = this.state.error
            this.setState({
                processingStage: null,
                isExpanded: error != null,
                isDisabled: this.viewInputs.disabled === true,
            })
        }
    }
    cancelRecording = async (): Promise<void> => {
        this.releaseRecordingResources()
        this.selectedTextAtRecordingStart = undefined
        this.setState({
            isRecording: false,
            samples: [],
            durationMs: 0,
            processingStage: null,
            isExpanded: this.state.error != null,
            isDisabled: this.viewInputs.disabled === true,
        })
    }
    dismissError = (): void => {
        this.setState({
            error: null,
            isExpanded: false,
        })
    }
    private releaseRecordingResources(): void {
        this.recordingStart?.abort()
        const resources = this.recordingResources
        this.recordingResources = undefined
        resources?.release()
    }
}
export class EditorVoiceInputCollectionLogic extends Logic<
    EditorVoiceInputLogicDependencies,
    Record<never, never>
> {
    private readonly controllers = new Map<string, EditorVoiceInputLogic>()
    private readonly initializationPromises = new Map<
        EditorVoiceInputLogic,
        Promise<void>
    >()
    constructor(deps: EditorVoiceInputLogicDependencies) {
        super({
            deps,
            initialState: {},
        })
    }
    get(
        editorId: string,
        props: EditorVoiceInputLogicProps,
    ): EditorVoiceInputLogic {
        let controller = this.controllers.get(editorId)
        if (!controller) {
            controller = new EditorVoiceInputLogic({
                ...this.deps,
                initialInputs: props,
            })
            this.controllers.set(editorId, controller)
        }
        return controller
    }
    updateComposerInputs(
        editorId: string,
        props: EditorVoiceInputLogicProps,
    ): void {
        const controller = this.get(editorId, props)
        controller.applyComposerInputs(props)
        void this.initializeController(controller)
    }
    cancelRecordings(): void {
        for (const controller of this.controllers.values()) {
            void controller.cancelRecording()
        }
    }
    protected async onInitialize(): Promise<void> {
        for (const controller of this.controllers.values()) {
            await this.initializeController(controller)
        }
    }
    protected async onCleanup(): Promise<void> {
        await Promise.all(
            [...this.controllers.values()].map((controller) =>
                controller.cleanup(),
            ),
        )
        this.controllers.clear()
        this.initializationPromises.clear()
    }
    private initializeController(
        controller: EditorVoiceInputLogic,
    ): Promise<void> {
        let initialization = this.initializationPromises.get(controller)
        if (!initialization) {
            initialization = controller.initialize()
            this.initializationPromises.set(controller, initialization)
        }
        return initialization
    }
}
