import { Logic, type TaskState } from '@app/common/features/core/logic/logic'
import type { ExtUIContextType } from '@/ui-scripts/types'
import type {
    EditorVoiceInputLogic,
    EditorVoiceInputLogicDependencies,
    EditorVoiceInputLogicProps,
    EditorVoiceInputLogicState,
} from './editor-voice-input/logic'
import type { EditorVoiceInputFooter } from './editor-voice-input'

interface VoiceRecordingState {
    startRecordingState: TaskState
    startRecordingError: string | null
    controller: EditorVoiceInputLogic | null
    recording: EditorVoiceInputLogicState | null
    footer: typeof EditorVoiceInputFooter | null
}

type VoiceRecordingDeps = Pick<ExtUIContextType, 'bgModules'> &
    EditorVoiceInputLogicDependencies & {
        initialInputs: EditorVoiceInputLogicProps
    }

const idle: VoiceRecordingState = {
    startRecordingState: 'pristine',
    startRecordingError: null,
    controller: null,
    recording: null,
    footer: null,
}

export class LazyVoiceRecordingLogic extends Logic<
    VoiceRecordingDeps,
    VoiceRecordingState
> {
    constructor(deps: VoiceRecordingDeps) {
        super({ deps, initialState: idle })
    }

    protected async onInitialize(): Promise<void> {
        this.setState(idle)
    }

    protected onInputsChange(): void {
        this.state.controller?.applyComposerInputs(this.currentInputs)
    }

    startRecording = async (): Promise<void> => {
        const signal = this.signal
        await this.executeTask('startRecording', async () => {
            try {
                let controller = this.state.controller
                if (!controller) {
                    const module = await import('./editor-voice-input')
                    if (signal.aborted) return
                    const instance = new module.EditorVoiceInputLogic({
                        globalReader: this.deps.globalReader,
                        bgModules: this.deps.bgModules,
                        initialInputs: this.currentInputs,
                    })
                    this.registerCleanup(
                        instance.subscribe(() =>
                            this.setState({ recording: instance.state }),
                        ),
                    )
                    this.setState({
                        controller: instance,
                        recording: instance.state,
                        footer: module.EditorVoiceInputFooter,
                    })
                    await instance.initialize()
                    if (signal.aborted) return
                    controller = instance
                }
                await controller.startRecording()
            } catch (error) {
                if (signal.aborted) return
                this.deps.bgModules.errorHandling.events.emitDetached({
                    type: 'captureError',
                    error,
                    options: {
                        context: 'annotation:start-recording',
                        errorClass: 'red',
                    },
                })
                throw error instanceof Error
                    ? error
                    : new Error('Unable to start recording.')
            }
        })
    }

    protected async onCleanup(): Promise<void> {
        await this.state.controller?.cleanup()
    }
}
